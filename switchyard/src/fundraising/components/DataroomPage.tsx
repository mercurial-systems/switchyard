import {Action} from "@fund/controls";
import { Button, Input, StatusBadge } from "@fund/controls";
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Download, FileText, FolderInput, Lock, Pencil, Send, Trash2, Upload } from "lucide-react";
import { DATAROOM_FOLDERS, type DataroomFile, type DataroomFolder, type DataroomPreview, type DataroomShare, type DataroomSnapshot } from "@shared/dataroom";
import type { DeckExport } from "@shared/deck";
import { LoadError, PageHeader, PageSkeleton, Section } from "./Page";

/** Live data room state: initial snapshot (null while loading), then every committed change pushed from main. */
export function useDataroom(): { snapshot: DataroomSnapshot | null; error: string | null; reload: () => void } {
    const [snapshot, setSnapshot] = useState<DataroomSnapshot | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        setError(null);
        void window.runway.dataroom.snapshot().then(setSnapshot, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)));
        return window.runway.subscribe((event) => { if (event.type === "dataroom") setSnapshot(event.snapshot); });
    }, [attempt]);
    return { snapshot, error, reload: () => setAttempt((n) => n + 1) };
}

/** Encrypted data room: founder files in five folders, previews, versions, share approvals and the ledger. */
export function DataroomPage() {
    const { snapshot, error: loadError, reload } = useDataroom();
    if (loadError) return <LoadError what="The data room" message={loadError} onRetry={reload} />;
    if (!snapshot) return <PageSkeleton label="Loading the data room" />;
    return <Dataroom files={snapshot.files} shares={snapshot.shares} />;
}

function Dataroom({ files, shares }: DataroomSnapshot) {
    const [folder, setFolder] = useState<DataroomFolder | "all">("all");
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [exports, setExports] = useState<DeckExport[]>([]);
    const input = useRef<HTMLInputElement>(null);
    const visible = files.filter((file) => folder === "all" || file.folder === folder);
    const selected = files.find((file) => file.id === selectedId) ?? null;
    const target: DataroomFolder = folder === "all" ? "Deck" : folder;

    useEffect(() => { void window.runway.deckExports().then(setExports); }, []);

    const run = async (work: () => Promise<unknown>) => {
        setError(null);
        try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(cause)); }
    };
    const upload = (list: FileList | null) => run(async () => {
        for (const file of Array.from(list ?? [])) {
            const saved = await window.runway.dataroom.upload({ folder: target, name: file.name, data: new Uint8Array(await file.arrayBuffer()) });
            setSelectedId(saved.id);
        }
    });
    const drop = (event: DragEvent) => {
        event.preventDefault();
        void upload(event.dataTransfer.files);
    };

    return (
        <div className="min-h-0 flex-1 overflow-y-auto" onDragOver={(event) => event.preventDefault()} onDrop={drop}>
            <div className="mx-auto w-full max-w-6xl space-y-6 px-8 pb-16 pt-8">
                <PageHeader
                    eyebrow="Data Room"
                    title="Data Room"
                    description={<>Each file has its own encryption key. Agents can read and add files. Review the sharing history below.</>}
                    aside={
                        <div className="flex items-center gap-2">
                            <input ref={input} type="file" multiple hidden onChange={(event) => { void upload(event.target.files); event.target.value = ""; }} />
                            {exports.length ? (
                                <select aria-label="File a deck export" className="h-8 rounded-lg border border-line bg-card px-2 text-[12px] text-ink-2" value="" onChange={(event) => { const name = event.target.value; if (name) void run(async () => setSelectedId((await window.runway.dataroom.fileDeckExport(name)).id)); }}>
                                    <option value="">File a deck export…</option>
                                    {exports.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
                                </select>
                            ) : null}
                            <Button size="sm" onClick={() => input.current?.click()}><Upload size={13} /> Upload to {target}</Button>
                        </div>
                    }
                />
                {error ? <p role="alert" className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-danger">{error}</p> : null}
                <div className="grid grid-cols-[160px_minmax(0,1fr)_340px] gap-4">
                    <nav aria-label="Folders" className="space-y-0.5">
                        {(["all", ...DATAROOM_FOLDERS] as const).map((name) => {
                            const count = name === "all" ? files.length : files.filter((file) => file.folder === name).length;
                            return (
                                <Action key={name} aria-current={folder === name || undefined} onClick={() => setFolder(name)} className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[12px] ${folder === name ? "bg-raised text-ink" : "text-ink-2 hover:bg-raised/60"}`}>
                                    <span>{name === "all" ? "All files" : name}</span><span className="font-mono text-[10px] text-ink-3">{count}</span>
                                </Action>
                            );
                        })}
                        <p className="flex items-start gap-1.5 px-2.5 pt-3 text-[11px] leading-5 text-ink-3"><Lock size={11} className="mt-1 shrink-0" />Drop files anywhere to add them to {target}.</p>
                    </nav>
                    <div className="min-w-0 rounded-xl border border-line bg-panel">
                        {visible.length === 0 ? (
                            <div className="px-5 py-14 text-center text-[12px] text-ink-3">No files{folder === "all" ? "" : ` in ${folder}`} yet. Upload your deck, financial model, incorporation documents or team bios.</div>
                        ) : (
                            <table className="w-full table-fixed whitespace-nowrap text-left text-[12px]">
                                <thead className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-3"><tr><th className="px-4 py-2.5 font-normal">Name</th><th className="w-24 font-normal">Folder</th><th className="w-12 font-normal">Ver</th><th className="w-20 font-normal">Size</th><th className="w-24 pr-4 font-normal">Added by</th></tr></thead>
                                <tbody>
                                    {visible.map((file) => (
                                        <tr key={file.id} aria-selected={file.id === selectedId} onClick={() => setSelectedId(file.id)} className={`cursor-pointer border-t border-line ${file.id === selectedId ? "bg-raised" : "hover:bg-raised/50"}`}>
                                            <td className="px-4 py-2.5"><span className="flex items-center gap-2 text-ink"><FileText size={13} className="shrink-0 text-ink-3" /><span className="truncate">{file.name}</span></span></td>
                                            <td className="text-ink-2">{file.folder}</td>
                                            <td className="font-mono text-ink-2">v{file.version}</td>
                                            <td className="font-mono text-ink-2">{bytes(file.size)}</td>
                                            <td className="pr-4 text-ink-2">{file.origin === "deck_export" ? "Deck export" : file.updatedBy === "founder" ? "You" : <span className="text-iris">Agent</span>}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}
                    </div>
                    {selected ? <FileDetail key={selected.id} file={selected} shares={shares.filter((share) => share.fileId === selected.id)} run={run} onDeleted={() => setSelectedId(null)} /> : <div className="rounded-xl border border-dashed border-line px-5 py-14 text-center text-[12px] text-ink-3">Select a file to preview it, rename, move, share or delete it.</div>}
                </div>
                <Section title="Share ledger" count={shares.length}>
                    <Ledger shares={shares} />
                </Section>
            </div>
        </div>
    );
}

function FileDetail({ file, shares, run, onDeleted }: { file: DataroomFile; shares: DataroomShare[]; run: (work: () => Promise<unknown>) => Promise<void>; onDeleted: () => void }) {
    const [preview, setPreview] = useState<DataroomPreview | null>(null);
    const [name, setName] = useState(file.name);
    const [renaming, setRenaming] = useState(false);
    const [recipient, setRecipient] = useState("");
    const [confirmDelete, setConfirmDelete] = useState(false);
    const replace = useRef<HTMLInputElement>(null);
    useEffect(() => { void window.runway.dataroom.preview(file.id).then(setPreview).catch(() => setPreview({ mime: file.mime, kind: "none", data: null, text: null })); }, [file.id, file.version]);
    const imageUrl = useMemo(() => preview?.kind === "image" && preview.data ? `data:${preview.mime};base64,${base64(preview.data)}` : null, [preview]);

    return (
        <aside aria-label={`File ${file.name}`} className="min-w-0 space-y-4 rounded-xl border border-line bg-panel p-4">
            <div>
                {renaming ? (
                    <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void run(async () => { await window.runway.dataroom.rename({ id: file.id, name }); setRenaming(false); }); }}>
                        <Input aria-label="File name" value={name} onChange={(event) => setName(event.target.value)} className="h-8 text-[12px]" autoFocus />
                        <Button size="sm" type="submit">Save</Button>
                    </form>
                ) : <h2 className="truncate text-[14px] font-medium text-ink" title={file.name}>{file.name}</h2>}
                <p className="mt-1 font-mono text-[10px] text-ink-3">{file.folder} · v{file.version} · {bytes(file.size)} · sha256 {file.sha256.slice(0, 10)}</p>
            </div>
            <div className="max-h-72 overflow-auto rounded-lg border border-line bg-card">
                {preview === null ? <p className="p-3 text-[11px] text-ink-3">Decrypting…</p>
                    : imageUrl ? <img src={imageUrl} alt={file.name} className="mx-auto max-h-72 object-contain" />
                    : preview.text ? <pre className="whitespace-pre-wrap p-3 font-mono text-[11px] leading-5 text-ink-2">{preview.text.slice(0, 8000)}</pre>
                    : <p className="p-3 text-[11px] text-ink-3">No preview for this type. Use Save copy to open it.</p>}
            </div>
            <div className="flex flex-wrap gap-1.5">
                <Button size="xs" variant="outline" onClick={() => setRenaming(!renaming)}><Pencil size={11} /> Rename</Button>
                <label className="flex items-center gap-1 rounded-md border border-line bg-card px-2 text-[11px] text-ink-2">
                    <FolderInput size={11} />
                    <select aria-label="Move to folder" className="bg-transparent py-1 text-ink-2" value={file.folder} onChange={(event) => void run(() => window.runway.dataroom.move({ id: file.id, folder: event.target.value as DataroomFolder }))}>
                        {DATAROOM_FOLDERS.map((folder) => <option key={folder}>{folder}</option>)}
                    </select>
                </label>
                <input ref={replace} type="file" hidden onChange={(event) => { const picked = event.target.files?.[0]; event.target.value = ""; if (picked) void run(async () => window.runway.dataroom.replace({ id: file.id, data: new Uint8Array(await picked.arrayBuffer()) })); }} />
                <Button size="xs" variant="outline" onClick={() => replace.current?.click()}><Upload size={11} /> New version</Button>
                <Button size="xs" variant="outline" onClick={() => void run(() => window.runway.dataroom.saveCopy(file.id))}><Download size={11} /> Save copy</Button>
                {confirmDelete
                    ? <Button size="xs" variant="destructive" onClick={() => void run(async () => { await window.runway.dataroom.remove(file.id); onDeleted(); })}>Delete every version</Button>
                    : <Button size="xs" variant="ghost" className="text-danger" onClick={() => setConfirmDelete(true)}><Trash2 size={11} /> Delete</Button>}
            </div>
            <form className="space-y-1.5" onSubmit={(event) => { event.preventDefault(); if (recipient.trim()) void run(async () => { await window.runway.dataroom.requestShare({ id: file.id, recipient }); setRecipient(""); }); }}>
                <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">Share v{file.version}</div>
                <div className="flex gap-2">
                    <Input aria-label="Share with" value={recipient} onChange={(event) => setRecipient(event.target.value)} placeholder="partner@fund.com" className="h-8 text-[12px]" />
                    <Button size="sm" type="submit" variant="outline"><Send size={12} /> Request</Button>
                </div>
                <p className="text-[11px] leading-5 text-ink-3">Creates an approval; once approved it is recorded in the ledger and you deliver the copy.</p>
            </form>
            {file.versions.length > 1 ? (
                <div>
                    <div className="mb-1 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">Versions</div>
                    <ul className="space-y-0.5 font-mono text-[11px] text-ink-2">{[...file.versions].reverse().map((version) => <li key={version.version}>v{version.version} · {bytes(version.size)} · {new Date(version.createdAt).toLocaleString()} · {version.actor === "founder" ? "you" : "agent"}</li>)}</ul>
                </div>
            ) : null}
            {shares.length ? <Ledger shares={shares} compact /> : null}
        </aside>
    );
}

function Ledger({ shares, compact = false }: { shares: DataroomShare[]; compact?: boolean }) {
    if (!shares.length) return <p className="text-[12px] text-ink-3">Nothing has been shared yet.</p>;
    return (
        <ul className="divide-y divide-line">
            {shares.map((share) => (
                <li key={share.id} className="flex items-center gap-3 py-2 text-[12px]">
                    <StatusBadge variant={share.status === "rejected" ? "destructive" : "secondary"} className={share.status === "pending" ? "rim-ember" : "rim-quiet"}>{share.status === "shared" ? "uploaded" : share.status}</StatusBadge>
                    <span className="min-w-0 flex-1 truncate text-ink">{compact ? "" : <>{share.fileName} <span className="font-mono text-ink-3">v{share.version}</span> → </>}{share.recipient}</span>
                    <span className="shrink-0 font-mono text-[10px] text-ink-3">{share.via === "browser_upload" ? "form upload" : "approval"} · {new Date(share.decidedAt ?? share.at).toLocaleString()}</span>
                </li>
            ))}
        </ul>
    );
}

function bytes(size: number): string {
    return size < 1024 ? `${size} B` : size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function base64(data: Uint8Array): string {
    let binary = "";
    for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
    return btoa(binary);
}

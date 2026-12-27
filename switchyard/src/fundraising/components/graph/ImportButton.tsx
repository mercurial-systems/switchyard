import {Action} from "@fund/controls";
import { useRef, useState } from "react";
import { Upload } from "lucide-react";

/** Contacts CSV import into the investor graph (Graph page, Settings, first run). */
export function ImportButton({ onDone }: { onDone: (message: string) => void }) {
    const input = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const read = async (file: File) => {
        setBusy(true);
        try {
            if (file.name.toLowerCase().endsWith(".json")) {
                const count = await window.runway.graph.importTargets(await file.text());
                onDone(`Imported ${count.nodes} investors and ${count.lists} lists.`);
                return;
            }
            const result = await window.runway.graph.importContacts({ format: "auto", fileName: file.name, text: await file.text() });
            onDone(`Imported ${result.created.toLocaleString()} new, ${result.updated.toLocaleString()} updated from ${result.format === "generic" ? "CSV" : result.format}${result.linked ? ` · ${result.linked} matched to firms` : ""}${result.skipped ? ` · ${result.skipped} rows skipped` : ""}`);
        } catch (error) {
            onDone(`Import failed: ${error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(error)}`);
        } finally {
            setBusy(false);
            if (input.current) input.current.value = "";
        }
    };
    return (
        <>
            <input ref={input} type="file" accept=".csv,text/csv,.json,application/json" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void read(file); }} />
            <Action onClick={() => input.current?.click()} disabled={busy} title="A Raise target JSON file, LinkedIn Connections.csv, Google or Outlook contacts, or any CSV with name/email columns. Read locally; nothing is uploaded." className="flex h-8 items-center gap-2 rounded-[7px] border border-line-strong px-3 text-[11px] text-ink hover:bg-raised disabled:opacity-50">
                <Upload size={12} />{busy ? "Importing…" : "Import contacts"}
            </Action>
        </>
    );
}

/** RFC 4180 CSV: quoted fields, doubled quotes, CR/LF/CRLF, leading BOM. */
export function parseCsv(input: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = "";
    let quoted = false;
    const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
    for (let i = 0; i < text.length; i++) {
        const char = text[i]!;
        if (quoted) {
            if (char === '"' && text[i + 1] === '"') { field += '"'; i++; }
            else if (char === '"') quoted = false;
            else field += char;
        } else if (char === '"' && field === "") quoted = true;
        else if (char === ",") { row.push(field); field = ""; }
        else if (char === "\n" || char === "\r") {
            if (char === "\r" && text[i + 1] === "\n") i++;
            row.push(field);
            rows.push(row);
            row = [];
            field = "";
        } else field += char;
    }
    if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }
    return rows.filter((cells) => cells.some((cell) => cell.trim() !== ""));
}

export type ContactFormat = "linkedin" | "google" | "outlook" | "generic";

export interface ImportedContact {
    name: string;
    email: string | null;
    company: string | null;
    title: string | null;
    linkedinUrl: string | null;
    location: string | null;
    /** Epoch ms of LinkedIn "Connected On", when present. */
    connectedOn: number | null;
}

export interface ContactImport {
    format: ContactFormat;
    contacts: ImportedContact[];
    skipped: number;
}

// Header synonyms, lowercase. Order matters: the first header present wins.
const COLUMNS = {
    first: ["first name", "given name", "firstname"],
    last: ["last name", "family name", "surname", "lastname"],
    full: ["name", "full name", "display name", "contact"],
    email: ["email address", "e-mail address", "e-mail 1 - value", "email", "e-mail", "email 1", "primary email", "work email"],
    company: ["company", "organization name", "organization 1 - name", "organization", "firm", "employer", "company name"],
    // Outlook's "Title" is an honorific (Mr., Dr.), so "job title" comes first and plain "title" is not used for Outlook.
    title: ["position", "job title", "organization title", "organization 1 - title", "title", "role"],
    linkedin: ["url", "linkedin", "linkedin url", "profile url", "linkedin profile"],
    location: ["location", "city", "business city", "address 1 - city", "home city"],
    connected: ["connected on"],
} as const;

/**
 * Turns a founder's own export into contacts. Detects LinkedIn Connections.csv (including its
 * "Notes:" preamble), Google Contacts, Outlook, or any CSV with recognisable headers.
 */
export function parseContacts(input: string, format: ContactFormat | "auto" = "auto"): ContactImport {
    const rows = parseCsv(input);
    const headerIndex = rows.findIndex((cells) => {
        const lower = cells.map(normalizeHeader);
        return lower.some((cell) => (COLUMNS.first as readonly string[]).includes(cell) || (COLUMNS.full as readonly string[]).includes(cell) || (COLUMNS.email as readonly string[]).includes(cell));
    });
    if (headerIndex < 0) throw new Error("No header row with a name or email column was found.");
    const header = rows[headerIndex]!.map(normalizeHeader);
    const detected = format === "auto" ? detectFormat(header) : format;
    const column = (names: readonly string[], exclude: string[] = []) => {
        for (const name of names) {
            if (exclude.includes(name)) continue;
            const index = header.indexOf(name);
            if (index >= 0) return index;
        }
        return -1;
    };
    const at = {
        first: column(COLUMNS.first),
        last: column(COLUMNS.last),
        full: column(COLUMNS.full),
        email: column(COLUMNS.email),
        company: column(COLUMNS.company),
        title: column(COLUMNS.title, detected === "outlook" ? ["title"] : []),
        linkedin: column(COLUMNS.linkedin),
        location: column(COLUMNS.location),
        connected: column(COLUMNS.connected),
    };
    const contacts: ImportedContact[] = [];
    let skipped = 0;
    for (const cells of rows.slice(headerIndex + 1)) {
        const get = (index: number) => (index >= 0 ? (cells[index] ?? "").trim() : "") || null;
        const name = (get(at.full) ?? [get(at.first), get(at.last)].filter(Boolean).join(" ")).replace(/\s+/g, " ").trim();
        if (!name) { skipped++; continue; }
        const email = get(at.email);
        const linkedin = get(at.linkedin);
        contacts.push({
            name: name.slice(0, 200),
            email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email.toLowerCase().slice(0, 200) : null,
            company: get(at.company)?.slice(0, 160) ?? null,
            title: get(at.title)?.slice(0, 160) ?? null,
            linkedinUrl: linkedin && /^https?:\/\/([a-z]+\.)?linkedin\.com\//i.test(linkedin) ? linkedin.slice(0, 1000) : null,
            location: get(at.location)?.slice(0, 160) ?? null,
            connectedOn: parseDate(get(at.connected)),
        });
    }
    return { format: detected, contacts, skipped };
}

function normalizeHeader(cell: string): string {
    return cell.trim().toLowerCase().replace(/\s+/g, " ");
}

function detectFormat(header: string[]): ContactFormat {
    if (header.includes("connected on")) return "linkedin";
    if (header.includes("e-mail 1 - value") || header.includes("organization name") || header.includes("organization 1 - name")) return "google";
    if (header.includes("e-mail address") && header.includes("job title")) return "outlook";
    return "generic";
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** "15 Mar 2023" (LinkedIn), ISO dates, or anything Date.parse accepts; null if unreadable. */
function parseDate(value: string | null): number | null {
    if (!value) return null;
    const linkedin = /^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})$/.exec(value);
    if (linkedin) {
        const month = MONTHS.indexOf(linkedin[2]!.toLowerCase());
        if (month >= 0) return Date.UTC(Number(linkedin[3]), month, Number(linkedin[1]));
    }
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
}

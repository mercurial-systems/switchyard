export type HistoryMessage = { role: "user" | "assistant"; content: string };
export function compactHistory(history: HistoryMessage[], options?: {
    prompt?: string;
    limit?: number;
    onCompact?: (stats: { before: number; after: number; count: number }) => void;
    archive?: (id: string, text: string) => void;
}): HistoryMessage[];

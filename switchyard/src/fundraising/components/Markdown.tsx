import { CodeBlock } from "@fund/controls";
import type { ReactElement } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

export function Markdown({ children, streaming = false }: { children: string; streaming?: boolean }) {
    return (
        <div className={`transcript-markdown ${streaming ? "streaming-caret" : ""}`}>
            <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                    a: ({ href, children }) => {
                        const safe = href?.startsWith("https://") || href?.startsWith("http://") ? href : undefined;
                        return <a href={safe} target="_blank" rel="noreferrer">{children}</a>;
                    },
                    pre: ({ children }) => {
                        const code = children as ReactElement<{ className?: string; children?: unknown }>;
                        const language = /language-(\w+)/.exec(code.props?.className ?? "")?.[1]?.toLowerCase() ?? "text";
                        return <CodeBlock code={String(code.props?.children ?? "").replace(/\n$/, "")} language={language} className="my-3" />;
                    },
                }}
            >
                {children}
            </ReactMarkdown>
        </div>
    );
}

import { useState, type ComponentProps, type ReactNode } from "react";
import { Button as Base, type ButtonProps } from "@fund/components/motion/button/base";
import { Card } from "@fund/components/motion/card";
import { AnimatedBadge } from "@fund/components/motion/animated-badge";
import { Tabs, TabsList, TabsTrigger } from "@fund/components/motion/tabs";
import { CodeBlock as Code } from "@fund/components/agents/code-block";
import { cn } from "@fund/lib/utils";
export { Input } from "@fund/components/motion/input";
export { AnimatedNumber as RollingNumber } from "@fund/components/motion/animated-number";

type Size = "default" | "sm" | "xs" | "lg" | "icon" | "icon-sm" | "icon-xs" | "icon-lg";
type Variant = "primary" | "default" | "secondary" | "outline" | "destructive" | "ghost" | "link";
export function Button({
    size = "default",
    variant = "default",
    className,
    ...props
}: Omit<ButtonProps, "size" | "variant"> & { size?: Size; variant?: Variant }) {
    return (
        <Base
            {...props}
            size={size.startsWith("icon") ? "icon" : size === "lg" ? "md" : "sm"}
            variant={variant === "default" ? "primary" : variant === "destructive" || variant === "link" ? "ghost" : variant}
            className={cn(
                "font-medium disabled:opacity-45",
                size === "xs" && "h-7 px-2 text-[11px]",
                size === "icon-xs" && "size-6",
                size === "icon-sm" && "size-7",
                size === "icon-lg" && "size-10",
                variant === "destructive" && "bg-danger/10 text-danger hover:bg-danger/20 hover:text-danger",
                variant === "link" && "text-signal underline",
                className,
            )}
        />
    );
}
export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
    return (
        <textarea
            {...props}
            className={cn(
                "min-h-16 w-full rounded-xl border border-border bg-background px-3 py-2 text-[13px] outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/15 disabled:opacity-50",
                className,
            )}
        />
    );
}
export function Panel({ className, ...props }: ComponentProps<typeof Card>) {
    return <Card size="compact" className={cn("gap-0 rounded-2xl bg-panel py-0", className)} {...props} />;
}
export function StatusBadge({
    children,
    live,
    variant,
    className,
    tabularNums,
}: {
    children: ReactNode;
    live?: boolean;
    variant?: string;
    className?: string;
    tabularNums?: boolean;
}) {
    const status = variant === "destructive" ? "danger" : className?.includes("rim-ember") ? "warning" : live ? "success" : "neutral";
    return (
        <AnimatedBadge
            size="sm"
            status={status}
            showIcon={!!live}
            icon={<span className="size-1.5 rounded-full bg-current" />}
            className={cn("text-[11px]", tabularNums && "tabular-nums", className)}
        >
            {children}
        </AnimatedBadge>
    );
}
export function Segmented({
    items,
    value,
    onValueChange,
    className,
    ...props
}: {
    items: readonly { value: string; label: ReactNode; disabled?: boolean }[];
    value: string;
    onValueChange: (next: string) => void;
    className?: string;
    "aria-label"?: string;
}) {
    return (
        <Tabs variant="segment" value={value} onValueChange={onValueChange} className="min-w-0">
            <TabsList {...props} className={cn("p-0.5", className)}>
                {items.map((i) => (
                    <TabsTrigger key={i.value} value={i.value} disabled={i.disabled} className="min-h-6 px-2 py-1 text-[11px]">
                        {i.label}
                    </TabsTrigger>
                ))}
            </TabsList>
        </Tabs>
    );
}
export function Progress({
    value,
    label,
    trackClassName,
    indicatorClassName,
    className,
    ...props
}: {
    value: number;
    label?: ReactNode;
    trackClassName?: string;
    indicatorClassName?: string;
    className?: string;
    "aria-label"?: string;
}) {
    const width = Math.min(100, Math.max(value, 0));
    return (
        <div className={className}>
            {label}
            <div
                {...props}
                role="progressbar"
                aria-valuenow={width}
                className={cn("h-1 overflow-hidden rounded-full bg-muted", trackClassName)}
            >
                <div
                    className={cn(
                        "h-full rounded-full bg-linear-to-r from-signal to-signal/75 transition-[width] motion-reduce:transition-none",
                        indicatorClassName,
                    )}
                    style={{ width: width + "%" }}
                />
            </div>
        </div>
    );
}
export function CodeBlock({
    code,
    language,
    tabs,
    className,
}: {
    code?: string;
    language?: string;
    tabs?: { label: string; code: string; language: string }[];
    className?: string;
}) {
    const [index, setIndex] = useState("0");
    const selected = tabs?.[Number(index)] ?? tabs?.[0];
    const lang = selected?.language ?? language ?? "text";
    return (
        <div className={cn("min-w-0", className)}>
            {tabs && (
                <Segmented value={index} onValueChange={setIndex} items={tabs.map((t, i) => ({ label: t.label, value: String(i) }))} />
            )}
            <Code
                code={selected?.code ?? code ?? ""}
                language={
                    lang === "json" || lang === "typescript" || lang === "tsx" || lang === "bash" || lang === "diff" ? lang : "text"
                }
                maxHeight={320}
                wrap
            />
        </div>
    );
}

/** beUI press and focus feedback for canvas targets, menu items and toolbar actions. */
export function Action(props: ButtonProps) {
    return <Base unstyled pressScale={0.985} {...props} />;
}

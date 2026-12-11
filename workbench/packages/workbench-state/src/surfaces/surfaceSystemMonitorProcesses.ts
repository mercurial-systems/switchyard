import type {
    VerityHarnessSystemMonitorProcess,
    VerityHarnessSystemMonitorProcessRow,
    VerityHarnessSystemMonitorProcessSort,
} from "./surfaceSystemMonitorTypes.js";

export const VERITY_HARNESS_SYSTEM_MONITOR_PROCESS_SORT: VerityHarnessSystemMonitorProcessSort = {
    column: "cpu",
    direction: "descending",
};

export function verityHarnessSystemMonitorProcessesFilter(
    rows: readonly VerityHarnessSystemMonitorProcessRow[],
    filter: string,
): readonly VerityHarnessSystemMonitorProcessRow[] {
    const needle = filter.trim().toLowerCase();
    return needle
        ? rows.filter(({ process }) =>
              `${process.pid} ${process.name} ${process.user ?? ""} ${process.state ?? ""}`
                  .toLowerCase()
                  .includes(needle),
          )
        : rows;
}

/** Nulls remain last in both directions; PID breaks ties deterministically. */
export function verityHarnessSystemMonitorProcessesSort(
    rows: readonly VerityHarnessSystemMonitorProcessRow[],
    sort: VerityHarnessSystemMonitorProcessSort,
): readonly VerityHarnessSystemMonitorProcessRow[] {
    const direction = sort.direction === "ascending" ? 1 : -1;
    const field = (process: VerityHarnessSystemMonitorProcess): number | string | null => {
        switch (sort.column) {
            case "pid":
                return process.pid;
            case "name":
                return process.name;
            case "user":
                return process.user;
            case "cpu":
                return process.cpuPercent;
            case "memory":
                return process.memoryBytes;
            case "state":
                return process.state;
            case "threads":
                return process.threads;
        }
    };
    return [...rows].sort((a, b) => {
        const left = field(a.process);
        const right = field(b.process);
        if (left === null || right === null)
            return left === right ? a.process.pid - b.process.pid : left === null ? 1 : -1;
        const difference =
            typeof left === "number" && typeof right === "number"
                ? left - right
                : String(left).localeCompare(String(right));
        return difference * direction || a.process.pid - b.process.pid;
    });
}

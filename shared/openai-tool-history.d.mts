/** Bind each tool result name to its preceding declared assistant call before budget accounting. */
export function withToolResponseNames(init?: RequestInit, onBinding?: (stats: Readonly<{ tool_results: number; matched_results: number; added_names: number; wrapped_results: number }>) => void): RequestInit;

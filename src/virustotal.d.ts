export interface VirusTotalStore {
  get(key: string): Promise<string | null | undefined>;
  put(key: string, value: string): Promise<void>;
}

export function parseVirusTotalSvg(svg: string): {
  malicious: number;
  suspicious: number;
  undetected: number;
  label: string;
  color: string;
};

export interface VirusTotalCacheOptions {
  /** Fresh cache lifetime in hours; defaults to 168 (7 days). */
  cacheTtlHours?: string | number;
  /** Additional stale fallback window in hours; defaults to 168 (7 days). */
  staleTtlHours?: string | number;
}

export function handleVirusTotalRequest(
  request: Request,
  store: VirusTotalStore,
  options?: VirusTotalCacheOptions,
): Promise<Response | null>;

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

export function handleVirusTotalRequest(request: Request, store: VirusTotalStore): Promise<Response | null>;

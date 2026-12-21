export function openService(
  env: Record<string, string>,
  dev?: boolean,
): { api: (req: unknown, res: unknown) => Promise<boolean>; close: () => void };

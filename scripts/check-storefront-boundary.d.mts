export const ADMIN_CLIENT_MARKERS: readonly string[];

export function isAdminRoutePath(value: unknown): boolean;
export function findAdminBoundaryViolations(nextDir?: string): string[];
export function installStorefrontBoundaryExitCheck(options?: {
  phase?: string;
  nextDir?: string;
}): boolean;

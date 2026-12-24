import { QueryClient, QueryFunction } from "@tanstack/react-query";
import {
  isNetworkError,
  isQueueable,
  offlineQueuedResponse,
  queueRequest,
} from "./offline-queue";
import { toast } from "@/hooks/use-toast";

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    throw new Error(`${res.status}: ${text}`);
  }
}

export async function apiRequest(
  method: string,
  url: string,
  data?: unknown | undefined,
): Promise<Response> {
  const queueOffline = async () => {
    await queueRequest(method, url, data);
    toast({
      title: "Internet nahi hai",
      description: "Data browser mein save hua. Online aane par database mein save ho jayega.",
    });
    return offlineQueuedResponse();
  };

  const canQueue = isQueueable(method, url);
  if (canQueue && !navigator.onLine) return queueOffline();

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: data ? { "Content-Type": "application/json" } : {},
      body: data ? JSON.stringify(data) : undefined,
      credentials: "include",
    });
  } catch (err) {
    if (canQueue && isNetworkError(err)) return queueOffline();
    throw err;
  }

  await throwIfResNotOk(res);
  return res;
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey }) => {
    const res = await fetch(queryKey.join("/") as string, {
      credentials: "include",
    });

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      // Auto-refresh all data every 1 minute (only while the tab is open/visible)
      refetchInterval: 60_000,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: false,
      staleTime: 55_000,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});

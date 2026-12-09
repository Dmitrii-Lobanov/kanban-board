import { publicDemo, useBoardAuth } from "../../../providers/board-auth";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
} from "react";
import { ApiError } from "../../../api/api-error";
import { getBoards, subscribeToBoardRevisions } from "../../../api/boards";

export const boardsQueryKey = ["boards"] as const;

const streamEnabled =
  !import.meta.env.PROD || import.meta.env.VITE_BOARD_SSE === "true";

function subscribeToNetworkStatus(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);

  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

function readNetworkStatus() {
  return navigator.onLine;
}

export function useBoards(streamPaused = false, disconnectDemoEnabled = false) {
  const { getToken, isLoaded, isSignedIn } = useBoardAuth();
  const queryClient = useQueryClient();
  const canLoadBoards = isLoaded && isSignedIn;

  const [liveStatus, setLiveStatus] = useState<
    "quiet" | "reconnecting" | "unavailable"
  >("quiet");

  const boardsQuery = useQuery({
    queryKey: boardsQueryKey,
    queryFn: async () => getBoards(await getToken()),
    enabled: canLoadBoards,
    refetchOnWindowFocus: disconnectDemoEnabled ? false : undefined,
  });
  const boardId = boardsQuery.data?.[0]?.id;
  const readToken = useEffectEvent(() => getToken());

  useEffect(() => {
    if (!streamEnabled || !canLoadBoards || !boardId || streamPaused) {
      return;
    }

    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;

    const refreshIfBehind = async (revision: number) => {
      if (controller.signal.aborted) {
        return;
      }

      const boards =
        queryClient.getQueryData<Awaited<ReturnType<typeof getBoards>>>(
          boardsQueryKey
        );
      const current = boards?.find(board => board.id === boardId);

      if (current && current.changeRevision < revision) {
        await queryClient.invalidateQueries(
          { queryKey: boardsQueryKey, exact: true },
          { throwOnError: true }
        );
      }

      if (!controller.signal.aborted) {
        setLiveStatus("quiet");
      }
    };

    const connect = async () => {
      try {
        const token = await readToken();

        if (controller.signal.aborted) {
          return;
        }

        if (!token && !publicDemo) {
          setLiveStatus("unavailable");
          return;
        }

        await subscribeToBoardRevisions(
          boardId,
          token,
          controller.signal,
          refreshIfBehind
        );
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }

        if (
          error instanceof ApiError &&
          [401, 403, 404].includes(error.status)
        ) {
          setLiveStatus("unavailable");
          return;
        }

        setLiveStatus("reconnecting");
      }

      if (!controller.signal.aborted) {
        retry = setTimeout(() => void connect(), 2_000);
      }
    };

    void connect();

    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  }, [boardId, canLoadBoards, queryClient, streamPaused]);

  const isOnline = useSyncExternalStore(
    subscribeToNetworkStatus,
    readNetworkStatus
  );

  return {
    boardsQuery,
    liveStatus: isOnline ? liveStatus : ("offline" as const),
  };
}

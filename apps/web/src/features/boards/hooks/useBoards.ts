import { useAuth } from "@clerk/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../../api/api-error";
import { getBoards, hasBoardChanges } from "../../../api/boards";

export const boardsQueryKey = ["boards"] as const;

const boardChangesInterval = 5_000;

function isBoardAccessError(error: unknown): boolean {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

export function useBoards() {
  const { getToken, isLoaded, isSignedIn } = useAuth();
  const queryClient = useQueryClient();
  const canLoadBoards = isLoaded && isSignedIn;

  const boardsQuery = useQuery({
    queryKey: boardsQueryKey,
    queryFn: async () => getBoards(await getToken()),
    enabled: canLoadBoards,
  });

  const boardId = boardsQuery.data?.[0]?.id;

  useQuery({
    queryKey: ["board-changes", boardId],
    enabled: canLoadBoards && boardId !== undefined,
    retry: false,
    refetchInterval: query =>
      isBoardAccessError(query.state.error) ? false : boardChangesInterval,
    refetchOnReconnect: query => !isBoardAccessError(query.state.error),
    refetchOnWindowFocus: query => !isBoardAccessError(query.state.error),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      const boards =
        queryClient.getQueryData<Awaited<ReturnType<typeof getBoards>>>(
          boardsQueryKey
        );
      const board = boards?.find(candidate => candidate.id === boardId);

      if (!board || signal.aborted) {
        return null;
      }

      const changed = await hasBoardChanges(
        board.id,
        board.changeRevision,
        token,
        signal
      );

      if (changed && !signal.aborted) {
        await queryClient.invalidateQueries(
          { queryKey: boardsQueryKey, exact: true },
          { cancelRefetch: false }
        );
      }

      return changed;
    },
  });

  return boardsQuery;
}

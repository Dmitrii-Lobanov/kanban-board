import type { MessageEvent } from '@nestjs/common';
import { Client } from 'pg';
import { Observable, concatMap, merge, takeUntil, timer } from 'rxjs';

export function streamBoardRevisions(
  boardId: string,
  readRevision: () => Promise<number>,
  connectionString = process.env.BOARD_STREAM_DATABASE_URL ??
    process.env.DATABASE_URL,
): Observable<MessageEvent> {
  const revisions = new Observable<number>((subscriber) => {
    const client = new Client({
      connectionString,
      connectionTimeoutMillis: 5_000,
    });
    let reading = false;
    let dirty = false;

    const refresh = async () => {
      dirty = true;
      if (reading) {
        return;
      }

      reading = true;
      try {
        while (dirty && !subscriber.closed) {
          dirty = false;
          const revision = await readRevision();
          subscriber.next(revision);
        }
      } catch (error) {
        subscriber.error(error);
      } finally {
        reading = false;
      }
    };

    client.on('error', (error) => subscriber.error(error));
    client.on('end', () => subscriber.complete());
    client.on('notification', (notification) => {
      if (notification.payload === boardId) {
        void refresh();
      }
    });

    void (async () => {
      try {
        await client.connect();
        await client.query('LISTEN kanban_board_changes');
        await refresh();
      } catch (error) {
        subscriber.error(error);
      }
    })();

    return () => {
      void client.end().catch(() => undefined);
    };
  });

  return merge(
    revisions.pipe(
      concatMap((revision) => [
        { type: 'board-revision', data: String(revision) },
      ]),
    ),
    timer(15_000, 15_000).pipe(
      concatMap(() => [{ type: 'heartbeat', data: 'heartbeat' }]),
    ),
  ).pipe(takeUntil(timer(55_000)));
}

CREATE FUNCTION notify_board_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('kanban_board_changes', NEW."boardId");
  RETURN NEW;
END;
$$;

CREATE TRIGGER board_change_committed
AFTER INSERT ON "BoardChange"
FOR EACH ROW
EXECUTE FUNCTION notify_board_change();
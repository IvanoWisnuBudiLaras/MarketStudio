-- Decisions are user data and cannot safely be distinguished from later
-- changes. Keep them on rollback; migration 0008 owns the table lifecycle.
SELECT 1;

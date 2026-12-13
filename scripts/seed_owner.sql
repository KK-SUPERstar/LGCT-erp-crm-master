INSERT INTO adminpasswords (_id, removed, "user", password, salt, "loggedSessions")
VALUES ('91b269e5b791f9781cf74eec', false, '91b269e5b791f9781cf74eec', '$2a$10$JP6vDYPuDEpIoL1bX86MSeY0bhtULZwmI1QCT.o45P24oDKStANvW', 'salt123', '[]'::jsonb)
ON CONFLICT ("user") DO UPDATE SET password = EXCLUDED.password, salt = EXCLUDED.salt, "loggedSessions" = '[]'::jsonb;

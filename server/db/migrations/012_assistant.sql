-- The hostel assistant. A chat belongs to one signed-in user, or to one visitor's browser, and nobody else can open it.
CREATE TABLE chats(id INTEGER PRIMARY KEY,user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,visitor TEXT UNIQUE,last_at TEXT NOT NULL,CHECK((user_id IS NULL)!=(visitor IS NULL)));
CREATE TABLE chat_messages(id INTEGER PRIMARY KEY,chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,question TEXT NOT NULL,reply TEXT NOT NULL,intent TEXT NOT NULL,confidence REAL NOT NULL,lang TEXT NOT NULL,unhelpful INTEGER NOT NULL DEFAULT 0,reviewed INTEGER NOT NULL DEFAULT 0,at TEXT NOT NULL);
CREATE INDEX chat_messages_chat ON chat_messages(chat_id,id);
-- Questions the owner has checked, without personal details, for the next training. They are not linked to a chat or a person.
CREATE TABLE assistant_examples(id INTEGER PRIMARY KEY,text TEXT NOT NULL UNIQUE,intent TEXT NOT NULL,lang TEXT NOT NULL,added_at TEXT NOT NULL);

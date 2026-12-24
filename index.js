const TelegramBot = require("node-telegram-bot-api");
const { Pool } = require("pg");
const crypto = require("crypto");

// ============================
// НАСТРОЙКИ
// ============================

const TOKEN = process.env.BOT_TOKEN;
const DATABASE_URL = process.env.DATABASE_URL;

if (!TOKEN) throw new Error("Не найден BOT_TOKEN");
if (!DATABASE_URL) throw new Error("Не найден DATABASE_URL");

const bot = new TelegramBot(TOKEN, { polling: true });
const pool = new Pool({
  connectionString: DATABASE_URL
});

const states = new Map();
const games = new Map();

let botUsername = null;

const menu = {
  reply_markup: {
    keyboard: [
      ["✉️ Отправить сообщение"],
      ["🔗 Моя ссылка"],
      ["🎮 Играть"],
      ["📋 Заблокированные"],
      ["⚠️ Сообщить о проблеме"]
    ],
    resize_keyboard: true
  }
};

// ============================
// БАЗА ДАННЫХ
// ============================

async function initDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      telegram_id BIGINT PRIMARY KEY,
      username TEXT,
      first_name TEXT,
      link_token TEXT UNIQUE NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS messages (
      id BIGSERIAL PRIMARY KEY,
      sender_id BIGINT NOT NULL,
      receiver_id BIGINT NOT NULL,
      sender_username TEXT,
      sender_first_name TEXT,
      copied_message_id INTEGER,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS blocks (
      blocker_id BIGINT NOT NULL,
      blocked_id BIGINT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (blocker_id, blocked_id)
    );

    CREATE TABLE IF NOT EXISTS reveal_cooldowns (
      user_id BIGINT PRIMARY KEY,
      last_revealed_at TIMESTAMPTZ NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rate_limits (
      user_id BIGINT PRIMARY KEY,
      window_start TIMESTAMPTZ NOT NULL,
      message_count INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS messages_receiver_idx
    ON messages(receiver_id);
  `);

  console.log("База данных подключена!");
}

// ============================
// ПОЛЬЗОВАТЕЛИ
// ============================

async function saveUser(user) {
  const token = crypto.randomBytes(24).toString("hex");

  const result = await pool.query(`
    INSERT INTO users
      (telegram_id, username, first_name, link_token)
    VALUES ($1, $2, $3, $4)
    ON CONFLICT (telegram_id)
    DO UPDATE SET
      username = EXCLUDED.username,
      first_name = EXCLUDED.first_name
    RETURNING *
  `, [
    user.id,
    user.username || null,
    user.first_name || "Пользователь",
    token
  ]);

  return result.rows[0];
}

// ============================
// АНТИСПАМ
// ============================

async function checkSpam(userId) {
  const result = await pool.query(`
    INSERT INTO rate_limits
      (user_id, window_start, message_count)
    VALUES ($1, NOW(), 1)

    ON CONFLICT (user_id)
    DO UPDATE SET
      message_count =
        CASE
          WHEN rate_limits.window_start
            < NOW() - INTERVAL '1 minute'
          THEN 1
          ELSE rate_limits.message_count + 1
        END,
      window_start =
        CASE
          WHEN rate_limits.window_start
            < NOW() - INTERVAL '1 minute'
          THEN NOW()
          ELSE rate_limits.window_start
        END

    RETURNING message_count
  `, [userId]);

  return result.rows[0].message_count <= 5;
}

// ============================
// ПРОВЕРКА БЛОКИРОВКИ
// ============================

async function isBlocked(receiverId, senderId) {
  const result = await pool.query(`
    SELECT 1 FROM blocks
    WHERE blocker_id = $1 AND blocked_id = $2
  `, [receiverId, senderId]);

  return result.rowCount > 0;
}

// ============================
// СТАРТ И ССЫЛКИ
// ============================

bot.on("message", async (msg) => {
  if (!msg.from || !msg.chat || msg.chat.type !== "private") return;

  const id = msg.from.id;
  const text = msg.text ? msg.text.trim() : "";

  try {
    const user = await saveUser(msg.from);

    // START
    if (text.startsWith("/start")) {
      const payload = text.split(/\s+/)[1];

      states.delete(id);

      if (payload && payload.startsWith("to_")) {
        const code = payload.slice(3);

        let receiver;

        // Новые случайные ссылки
        if (/^[a-f0-9]{48}$/.test(code)) {
          const result = await pool.query(
            "SELECT telegram_id FROM users WHERE link_token = $1",
            [code]
          );
          receiver = result.rows[0]?.telegram_id;
        }

        // Поддержка старых ссылок
        else if (/^\d{1,20}$/.test(code)) {
          const result = await pool.query(
            "SELECT telegram_id FROM users WHERE telegram_id = $1",
            [code]
          );
          receiver = result.rows[0]?.telegram_id;
        }

        if (!receiver || Number(receiver) === id) {
          return bot.sendMessage(
            id,
            "Не удалось открыть ссылку или она недействительна.",
            menu
          );
        }

        states.set(id, {
          mode: "writing",
          receiver: Number(receiver)
        });

        return bot.sendMessage(
          id,
          "Привет! 👋\n\nОтправь другу анонимное сообщение!\n\nМожешь написать текст или отправить фото, видео, стикер либо кружок. ❤️",
          menu
        );
      }

      return bot.sendMessage(
        id,
        "Привет! 👋\nДобро пожаловать в анонимный бот!\n\nВыбери действие в меню.",
        menu
      );
    }

    // ОТМЕНА
    if (text === "/cancel" || text === "❌ Отмена") {
      states.delete(id);
      return bot.sendMessage(id, "Действие отменено.", menu);
    }

    // МОЯ ССЫЛКА
    if (text === "🔗 Моя ссылка") {
      states.delete(id);

      const link = `https://t.me/${botUsername}?start=to_${user.link_token}`;

      return bot.sendMessage(
        id,
        `Вот твоя ссылка на анонимные сообщения 👇\n\n🔗 ${link}\n\nПрикрепляй её в своих социальных сетях, чтобы тебе могли писать анонимные сообщения!`,
        menu
      );
    }

    // СООБЩИТЬ О ПРОБЛЕМЕ
    if (text === "⚠️ Сообщить о проблеме") {
      states.delete(id);

      return bot.sendMessage(
        id,
        "Если возникла проблема, напиши владельцу бота:\n@S1nvj\nhttps://t.me/S1nvj",
        menu
      );
    }

    // ИГРА
    if (text === "🎮 Играть") {
      states.delete(id);
      return startGame(id);
    }

    // ЗАБЛОКИРОВАННЫЕ
    if (text === "📋 Заблокированные" || text === "/blocked") {
      states.delete(id);

      const result = await pool.query(`
        SELECT b.blocked_id, u.username, u.first_name
        FROM blocks b
        LEFT JOIN users u ON u.telegram_id = b.blocked_id
        WHERE b.blocker_id = $1
        ORDER BY b.created_at DESC
        LIMIT 30
      `, [id]);

      if (!result.rows.length) {
        return bot.sendMessage(id, "У тебя пока нет заблокированных пользователей.", menu);
      }

      const buttons = result.rows.map(u => [{
        text: `🔓 ${u.username ? "@" + u.username : u.first_name || "Пользователь"}`,
        callback_data: `unblock_${u.blocked_id}`
      }]);

      return bot.sendMessage(
        id,
        "Нажми на пользователя, которого хочешь разблокировать:",
        {
          reply_markup: { inline_keyboard: buttons }
        }
      );
    }

    // НАЧАТЬ ОТПРАВКУ
    if (text === "✉️ Отправить сообщение") {
      states.set(id, { mode: "username" });

      return bot.sendMessage(
        id,
        "Напиши username друга, например @username.\n\nДруг должен хотя бы один раз запустить бота.",
        menu
      );
    }

    const state = states.get(id);

    // ПОИСК ПО USERNAME
    if (state?.mode === "username") {
      if (!text || text.length > 33) {
        return bot.sendMessage(id, "Введи корректный username.", menu);
      }

      const username = text.replace(/^@/, "").toLowerCase();

      if (!/^[a-z0-9_]{5,32}$/.test(username)) {
        return bot.sendMessage(id, "Проверь username и попробуй ещё раз.", menu);
      }

      const result = await pool.query(
        "SELECT telegram_id FROM users WHERE LOWER(username) = $1",
        [username]
      );

      const receiver = result.rows[0]?.telegram_id;

      if (!receiver) {
        return bot.sendMessage(
          id,
          "Не нашёл пользователя 😕\n\nОн должен хотя бы один раз запустить бота.",
          menu
        );
      }

      if (Number(receiver) === id) {
        return bot.sendMessage(id, "Нельзя написать самому себе.", menu);
      }

      states.set(id, {
        mode: "writing",
        receiver: Number(receiver)
      });

      return bot.sendMessage(
        id,
        "Теперь отправь сообщение другу.\n\nМожно отправить текст, фото, видео, стикер или кружок.",
        menu
      );
    }

    // ОТПРАВКА АНОНИМНОГО СООБЩЕНИЯ
    if (state?.mode === "writing") {
      if (text.startsWith("/")) {
        return bot.sendMessage(id, "Для отмены используй /cancel.", menu);
      }

      if (!(await checkSpam(id))) {
        return bot.sendMessage(
          id,
          "⏳ Слишком много сообщений! Подожди немного.",
          menu
        );
      }

      if (await isBlocked(state.receiver, id)) {
        states.delete(id);
        return bot.sendMessage(
          id,
          "Не удалось отправить сообщение.",
          menu
        );
      }

      const result = await pool.query(`
        INSERT INTO messages
          (sender_id, receiver_id, sender_username, sender_first_name)
        VALUES ($1, $2, $3, $4)
        RETURNING id
      `, [
        id,
        state.receiver,
        msg.from.username || null,
        msg.from.first_name || "Пользователь"
      ]);

      const messageId = result.rows[0].id;

      try {
        const copied = await bot.copyMessage(
          state.receiver,
          id,
          msg.message_id,
          {
            reply_markup: {
              inline_keyboard: [
                [{
                  text: "↩️ Ответить",
                  callback_data: `reply_${messageId}`
                }],
                [{
                  text: "👁 Раскрыть личность",
                  callback_data: `reveal_${messageId}`
                }],
                [{
                  text: "🚫 Заблокировать",
                  callback_data: `block_${messageId}`
                }]
              ]
            }
          }
        );

        await pool.query(
          "UPDATE messages SET copied_message_id = $1 WHERE id = $2",
          [copied.message_id, messageId]
        );

        states.delete(id);

        return bot.sendMessage(
          id,
          "✅ Твоё анонимное сообщение отправлено!",
          menu
        );

      } catch (error) {
        await pool.query("DELETE FROM messages WHERE id = $1", [messageId]);
        console.error("Ошибка отправки:", error.message);

        return bot.sendMessage(
          id,
          "Не удалось отправить сообщение. Возможно, получатель ещё не запускал бота.",
          menu
        );
      }
    }

    return bot.sendMessage(id, "Выбери действие в меню 👇", menu);

  } catch (error) {
    console.error("Ошибка обработки сообщения:", error.message);

    return bot.sendMessage(
      id,
      "Произошла ошибка. Попробуй ещё раз.",
      menu
    );
  }
});

// ============================
// ПОЛУЧЕНИЕ СООБЩЕНИЯ И ПРОВЕРКА
// ============================

async function getValidMessage(messageId, query) {
  const result = await pool.query(
    "SELECT * FROM messages WHERE id = $1",
    [messageId]
  );

  const original = result.rows[0];

  if (!original || !query.message || !query.message.chat) return null;

  if (Number(original.receiver_id) !== query.from.id) return null;

  if (Number(query.message.chat.id) !== query.from.id) return null;

  if (Number(original.copied_message_id) !== query.message.message_id) return null;

  return original;
}

// ============================
// КНОПКИ
// ============================

bot.on("callback_query", async (query) => {
  try {
    const id = query.from.id;
    const data = query.data || "";

    if (!query.message) {
      return bot.answerCallbackQuery(query.id);
    }

    // РАЗБЛОКИРОВКА
    if (data.startsWith("unblock_")) {
      const blockedId = data.slice(8);

      const result = await pool.query(`
        DELETE FROM blocks
        WHERE blocker_id = $1 AND blocked_id = $2
        RETURNING blocked_id
      `, [id, blockedId]);

      await bot.answerCallbackQuery(query.id, {
        text: result.rowCount ? "Пользователь разблокирован!" : "Не найдено."
      });

      return bot.sendMessage(id, "Готово! 🔓", menu);
    }

    // КРЕСТИКИ-НОЛИКИ
    if (data.startsWith("ttt_")) {
      return handleGame(query);
    }

    // ОТВЕТ / РАСКРЫТИЕ / БЛОКИРОВКА
    const match = data.match(/^(reply|reveal|block)_(\d+)$/);

    if (!match) {
      return bot.answerCallbackQuery(query.id);
    }

    const action = match[1];
    const messageId = match[2];

    const original = await getValidMessage(messageId, query);

    if (!original) {
      return bot.answerCallbackQuery(query.id, {
        text: "Сообщение не найдено или действие недоступно."
      });
    }

    // ОТВЕТ
    if (action === "reply") {
      await bot.answerCallbackQuery(query.id);

      states.set(id, {
        mode: "writing",
        receiver: Number(original.sender_id)
      });

      return bot.sendMessage(
        id,
        "↩️ Напиши ответ или отправь фото, видео, стикер либо кружок.",
        menu
      );
    }

    // БЛОКИРОВКА
    if (action === "block") {
      await pool.query(`
        INSERT INTO blocks (blocker_id, blocked_id)
        VALUES ($1, $2)
        ON CONFLICT DO NOTHING
      `, [id, original.sender_id]);

      await bot.answerCallbackQuery(query.id, {
        text: "Пользователь заблокирован."
      });

      return bot.sendMessage(
        id,
        "🚫 Пользователь больше не сможет отправлять тебе сообщения через бота.",
        menu
      );
    }

    // РАСКРЫТИЕ ЛИЧНОСТИ
    if (action === "reveal") {
      const cooldown = await pool.query(`
        INSERT INTO reveal_cooldowns (user_id, last_revealed_at)
        VALUES ($1, NOW())

        ON CONFLICT (user_id)
        DO UPDATE SET last_revealed_at = NOW()
        WHERE reveal_cooldowns.last_revealed_at
          <= NOW() - INTERVAL '3 hours'

        RETURNING user_id
      `, [id]);

      if (!cooldown.rowCount) {
        const remaining = await pool.query(`
          SELECT GREATEST(
            0,
            CEIL(
              180 - EXTRACT(EPOCH FROM
                (NOW() - last_revealed_at)
              ) / 60
            )
          ) AS minutes
          FROM reveal_cooldowns
          WHERE user_id = $1
        `, [id]);

        await bot.answerCallbackQuery(query.id, {
          text: `Подожди ещё ${remaining.rows[0].minutes} мин.`,
          show_alert: true
        });

        return;
      }

      await bot.answerCallbackQuery(query.id);

      if (original.sender_username) {
        return bot.sendMessage(
          id,
          `👁 Личность отправителя раскрыта!\n\nUsername: @${original.sender_username}\n\nТеперь ты знаешь, кто отправил это сообщение.`
        );
      }

      return bot.sendMessage(
        id,
        `👁 Личность отправителя раскрыта!\n\nИмя: ${original.sender_first_name}\n\nУ отправителя нет публичного username.`
      );
    }

  } catch (error) {
    console.error("Ошибка кнопки:", error.message);

    try {
      await bot.answerCallbackQuery(query.id, {
        text: "Произошла ошибка. Попробуй позже."
      });
    } catch (_) {}
  }
});

// ============================
// КРЕСТИКИ-НОЛИКИ
// ============================

const WIN_LINES = [
  [0,1,2], [3,4,5], [6,7,8],
  [0,3,6], [1,4,7], [2,5,8],
  [0,4,8], [2,4,6]
];

function winner(board) {
  for (const [a,b,c] of WIN_LINES) {
    if (board[a] && board[a] === board[b] && board[b] === board[c]) {
      return board[a];
    }
  }

  return board.every(Boolean) ? "draw" : null;
}

function findMove(board, symbol) {
  for (let i = 0; i < 9; i++) {
    if (board[i] !== null) continue;

    const copy = [...board];
    copy[i] = symbol;

    if (winner(copy) === symbol) return i;
  }

  return null;
}

function computerMove(board) {
  let move = findMove(board, "O");
  if (move !== null) return move;

  move = findMove(board, "X");
  if (move !== null) return move;

  if (board[4] === null) return 4;

  const free = board
    .map((v, i) => v === null ? i : null)
    .filter(v => v !== null);

  return free[Math.floor(Math.random() * free.length)];
}

function gameKeyboard(board, finished = false) {
  if (finished) {
    return {
      inline_keyboard: [
        [{ text: "🔄 Новая игра", callback_data: "ttt_new" }],
        [{ text: "❌ Закончить", callback_data: "ttt_exit" }]
      ]
    };
  }

  const rows = [];

  for (let r = 0; r < 3; r++) {
    const row = [];

    for (let c = 0; c < 3; c++) {
      const i = r * 3 + c;

      row.push({
        text: board[i] || "▫️",
        callback_data: board[i] ? "ttt_used" : `ttt_${i}`
      });
    }

    rows.push(row);
  }

  rows.push([
    { text: "🔄 Новая игра", callback_data: "ttt_new" },
    { text: "❌ Выйти", callback_data: "ttt_exit" }
  ]);

  return { inline_keyboard: rows };
}

function gameText(board, status = "Твой ход! Ты играешь за ❌") {
  let result = "🎮 КРЕСТИКИ-НОЛИКИ\n\n";

  for (let i = 0; i < 9; i++) {
    result += (board[i] || "▫️") + (i % 3 === 2 ? "\n" : " ");
  }

  return result + "\n" + status;
}

async function startGame(id, messageId = null) {
  const board = Array(9).fill(null);
  games.set(id, board);

  if (messageId) {
    return bot.editMessageText(gameText(board), {
      chat_id: id,
      message_id: messageId,
      reply_markup: gameKeyboard(board)
    });
  }

  return bot.sendMessage(id, gameText(board), {
    reply_markup: gameKeyboard(board)
  });
}

async function handleGame(query) {
  const id = query.from.id;
  const data = query.data;
  const messageId = query.message.message_id;

  if (data === "ttt_used") {
    return bot.answerCallbackQuery(query.id, {
      text: "Эта клетка занята!"
    });
  }

  if (data === "ttt_new") {
    await bot.answerCallbackQuery(query.id);
    return startGame(id, messageId);
  }

  if (data === "ttt_exit") {
    games.delete(id);
    await bot.answerCallbackQuery(query.id);

    return bot.editMessageText("Игра завершена!", {
      chat_id: id,
      message_id: messageId
    });
  }

  const board = games.get(id);

  if (!board) {
    return bot.answerCallbackQuery(query.id, {
      text: "Начни новую игру!"
    });
  }

  const index = Number(data.slice(4));

  if (!Number.isInteger(index) || index < 0 || index > 8) {
    return bot.answerCallbackQuery(query.id);
  }

  if (board[index] !== null) {
    return bot.answerCallbackQuery(query.id, {
      text: "Клетка занята!"
    });
  }

  await bot.answerCallbackQuery(query.id);

  board[index] = "X";

  let result = winner(board);

  if (result === "X" || result === "draw") {
    games.delete(id);

    return bot.editMessageText(
      gameText(board, result === "X" ? "🎉 Ты победил!" : "🤝 Ничья!"),
      {
        chat_id: id,
        message_id: messageId,
        reply_markup: gameKeyboard(board, true)
      }
    );
  }

  const move = computerMove(board);

  if (move !== undefined && move !== null) {
    board[move] = "O";
  }

  result = winner(board);

  if (result) {
    games.delete(id);

    return bot.editMessageText(
      gameText(board, result === "O" ? "🤖 Я победил!" : "🤝 Ничья!"),
      {
        chat_id: id,
        message_id: messageId,
        reply_markup: gameKeyboard(board, true)
      }
    );
  }

  return bot.editMessageText(gameText(board), {
    chat_id: id,
    message_id: messageId,
    reply_markup: gameKeyboard(board)
  });
}

// ============================
// ЗАПУСК
// ============================

bot.on("polling_error", (error) => {
  console.error("Telegram polling:", error.message);
});

async function main() {
  await initDatabase();

  const me = await bot.getMe();
  botUsername = me.username;

  console.log(`Бот @${botUsername} запущен!`);
}

main().catch(error => {
  console.error("Ошибка запуска:", error);
  process.exit(1);
});

process.on("SIGTERM", async () => {
  await bot.stopPolling();
  await pool.end();
  process.exit(0);
});

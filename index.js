
const TelegramBot = require("node-telegram-bot-api");

const TOKEN = process.env.BOT_TOKEN;

if (!TOKEN) {
  throw new Error("Не найдена переменная BOT_TOKEN в Railway");
}

const bot = new TelegramBot(TOKEN, { polling: true });

const users = new Map();
const states = new Map();
const messages = new Map();
const games = new Map();

let messageCounter = 1;

const menu = {
  reply_markup: {
    keyboard: [
      ["✉️ Отправить сообщение"],
      ["🔗 Моя ссылка"],
      ["🎮 Играть"],
      ["⚠️ Сообщить о проблеме"]
    ],
    resize_keyboard: true
  }
};

// --------------------
// АНОНИМНЫЕ СООБЩЕНИЯ
// --------------------

function saveUser(user) {
  if (user.username) {
    users.set(user.username.toLowerCase(), user.id);
  }
}

bot.onText(/\/start(?:\s+(.*))?/, async (msg, match) => {
  const id = msg.from.id;
  const payload = match[1];

  saveUser(msg.from);

  if (payload && payload.startsWith("to_")) {
    const receiverId = Number(payload.slice(3));

    if (!receiverId || receiverId === id) {
      return bot.sendMessage(id, "Нельзя отправить сообщение самому себе.", menu);
    }

    states.set(id, {
      mode: "writing",
      receiver: receiverId
    });

    return bot.sendMessage(
      id,
      "Привет! 👋\nНапиши анонимное сообщение другу.",
      menu
    );
  }

  states.delete(id);

  return bot.sendMessage(
    id,
    "Привет! 👋\nДобро пожаловать в анонимный бот!",
    menu
  );
});

bot.on("message", async (msg) => {
  if (!msg.text || msg.text.startsWith("/start")) return;

  const id = msg.from.id;
  const text = msg.text.trim();

  saveUser(msg.from);

  // Моя ссылка
  if (text === "🔗 Моя ссылка") {
    states.delete(id);

    try {
      const me = await bot.getMe();
      const link = `https://t.me/${me.username}?start=to_${id}`;

      return bot.sendMessage(
        id,
        `Твоя личная ссылка:\n${link}\n\nОтправь её другу, чтобы он мог написать тебе анонимно.`,
        menu
      );
    } catch (error) {
      console.error(error);
      return bot.sendMessage(id, "Не удалось создать ссылку.", menu);
    }
  }

  // Сообщить о проблеме
  if (text === "⚠️ Сообщить о проблеме") {
    states.delete(id);

    return bot.sendMessage(
      id,
      "Если возникла проблема, напиши владельцу бота:\n@S1nvj\nhttps://t.me/S1nvj",
      menu
    );
  }

  // Начать игру
  if (text === "🎮 Играть") {
    states.delete(id);
    return startGame(id);
  }

  // Отправить сообщение
  if (text === "✉️ Отправить сообщение") {
    states.set(id, { mode: "username" });

    return bot.sendMessage(
      id,
      "Напиши username друга (например @username).\n\nИли перейди по личной ссылке друга — бот предложит написать ему сообщение.",
      menu
    );
  }

  const state = states.get(id);

  // Поиск друга по username
  if (state && state.mode === "username") {
    const username = text.replace("@", "").toLowerCase();
    const receiverId = users.get(username);

    if (!receiverId) {
      return bot.sendMessage(
        id,
        "Не нашёл этого пользователя 😕\n\nДруг должен хотя бы один раз запустить бота. Попробуй ещё раз или используй его личную ссылку.",
        menu
      );
    }

    if (receiverId === id) {
      return bot.sendMessage(id, "Нельзя написать самому себе.", menu);
    }

    states.set(id, {
      mode: "writing",
      receiver: receiverId
    });

    return bot.sendMessage(
      id,
      "Теперь напиши сообщение. Оно будет отправлено анонимно.",
      menu
    );
  }

  // Отправка анонимного сообщения
  if (state && state.mode === "writing") {
    const receiverId = state.receiver;

    try {
      const currentMessageId = messageCounter++;

      messages.set(currentMessageId, {
        sender: id,
        receiver: receiverId
      });

      await bot.sendMessage(
        receiverId,
        `💌 Тебе пришло анонимное сообщение:\n\n${text}`,
        {
          reply_markup: {
            inline_keyboard: [[
              {
                text: "↩️ Ответить",
                callback_data: `reply_${currentMessageId}`
              }
            ]]
          }
        }
      );

      states.delete(id);

      return bot.sendMessage(id, "✅ Сообщение отправлено!", menu);
    } catch (error) {
      console.error(error);

      return bot.sendMessage(
        id,
        "Не удалось отправить сообщение. Возможно, друг ещё не запускал бота.",
        menu
      );
    }
  }

  return bot.sendMessage(id, "Выбери действие в меню 👇", menu);
});

// --------------------
// КРЕСТИКИ-НОЛИКИ
// --------------------

const WIN_LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6]
];

function checkWinner(board) {
  for (const line of WIN_LINES) {
    const [a, b, c] = line;

    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return board[a];
    }
  }

  if (board.every(cell => cell !== null)) return "draw";

  return null;
}

function findWinningMove(board, symbol) {
  for (let i = 0; i < 9; i++) {
    if (board[i] !== null) continue;

    const copy = [...board];
    copy[i] = symbol;

    if (checkWinner(copy) === symbol) return i;
  }

  return null;
}

function botMove(board) {
  // Сначала бот пытается выиграть
  let move = findWinningMove(board, "O");
  if (move !== null) return move;

  // Если игрок может выиграть — блокируем
  move = findWinningMove(board, "X");
  if (move !== null) return move;

  // Берём центр
  if (board[4] === null) return 4;

  // Затем углы
  const corners = [0, 2, 6, 8].filter(i => board[i] === null);

  if (corners.length) {
    return corners[Math.floor(Math.random() * corners.length)];
  }

  // Иначе случайная свободная клетка
  const free = board
    .map((cell, index) => cell === null ? index : null)
    .filter(index => index !== null);

  return free[Math.floor(Math.random() * free.length)];
}

function gameKeyboard(board, finished = false) {
  if (finished) {
    return {
      inline_keyboard: [
        [{ text: "🔄 Новая игра", callback_data: "ttt_new" }],
        [{ text: "❌ Закончить игру", callback_data: "ttt_exit" }]
      ]
    };
  }

  const rows = [];

  for (let row = 0; row < 3; row++) {
    const buttons = [];

    for (let col = 0; col < 3; col++) {
      const index = row * 3 + col;

      buttons.push({
        text: board[index] || "▫️",
        callback_data: board[index] ? "ttt_used" : `ttt_${index}`
      });
    }

    rows.push(buttons);
  }

  rows.push([
    { text: "🔄 Новая игра", callback_data: "ttt_new" },
    { text: "❌ Выйти", callback_data: "ttt_exit" }
  ]);

  return { inline_keyboard: rows };
}

function gameText(board, status = "Твой ход! Ты играешь за ❌") {
  return (
    "🎮 КРЕСТИКИ-НОЛИКИ\n\n" +
    board.map((cell, i) => cell || "▫️").reduce((result, cell, i) => {
      return result + cell + (i % 3 === 2 ? "\n" : " ");
    }, "") +
    "\n" + status
  );
}

async function startGame(id, messageId = null) {
  const board = Array(9).fill(null);

  games.set(id, board);

  const options = {
    reply_markup: gameKeyboard(board)
  };

  if (messageId) {
    return bot.editMessageText(
      gameText(board),
      {
        chat_id: id,
        message_id: messageId,
        ...options
      }
    );
  }

  return bot.sendMessage(id, gameText(board), options);
}

// --------------------
// ОБРАБОТКА ИГРОВЫХ КНОПОК
// --------------------

bot.on("callback_query", async (query) => {
  const id = query.from.id;
  const data = query.data;
  const messageId = query.message.message_id;

  if (data === "ttt_used") {
    return bot.answerCallbackQuery(query.id, {
      text: "Эта клетка уже занята!"
    });
  }

  if (data === "ttt_new") {
    await bot.answerCallbackQuery(query.id);
    return startGame(id, messageId);
  }

  if (data === "ttt_exit") {
    games.delete(id);
    await bot.answerCallbackQuery(query.id);

    return bot.editMessageText(
      "Игра завершена. Захочешь сыграть — нажми 🎮 Играть!",
      {
        chat_id: id,
        message_id: messageId
      }
    );
  }

  if (data.startsWith("ttt_")) {
    const board = games.get(id);

    if (!board) {
      await bot.answerCallbackQuery(query.id, {
        text: "Начни новую игру!"
      });
      return;
    }

    const index = Number(data.slice(4));

    if (!Number.isInteger(index) || index < 0 || index > 8) {
      return bot.answerCallbackQuery(query.id);
    }

    if (board[index] !== null) {
      return bot.answerCallbackQuery(query.id, {
        text: "Эта клетка уже занята!"
      });
    }

    await bot.answerCallbackQuery(query.id);

    // Ход игрока
    board[index] = "X";

    let result = checkWinner(board);

    if (result === "X") {
      games.delete(id);

      return bot.editMessageText(
        gameText(board, "🎉 Ты победил! Поздравляю!"),
        {
          chat_id: id,
          message_id: messageId,
          reply_markup: gameKeyboard(board, true)
        }
      );
    }

    if (result === "draw") {
      games.delete(id);

      return bot.editMessageText(
        gameText(board, "🤝 Ничья!"),
        {
          chat_id: id,
          message_id: messageId,
          reply_markup: gameKeyboard(board, true)
        }
      );
    }

    // Ход бота
    const computerMove = botMove(board);
    board[computerMove] = "O";

    result = checkWinner(board);

    if (result === "O") {
      games.delete(id);

      return bot.editMessageText(
        gameText(board, "🤖 Я победил! Сыграем ещё?"),
        {
          chat_id: id,
          message_id: messageId,
          reply_markup: gameKeyboard(board, true)
        }
      );
    }

    if (result === "draw") {
      games.delete(id);

      return bot.editMessageText(
        gameText(board, "🤝 Ничья!"),
        {
          chat_id: id,
          message_id: messageId,
          reply_markup: gameKeyboard(board, true)
        }
      );
    }

    return bot.editMessageText(
      gameText(board, "Твой ход! Ты играешь за ❌"),
      {
        chat_id: id,
        message_id: messageId,
        reply_markup: gameKeyboard(board)
      }
    );
  }

  // Ответ на анонимное сообщение
  if (data && data.startsWith("reply_")) {
    const originalId = Number(data.slice(6));
    const original = messages.get(originalId);

    await bot.answerCallbackQuery(query.id);

    if (!original || original.receiver !== id) {
      return bot.sendMessage(id, "Не удалось найти это сообщение.", menu);
    }

    states.set(id, {
      mode: "writing",
      receiver: original.sender
    });

    return bot.sendMessage(
      id,
      "Напиши ответ. Он будет отправлен собеседнику.",
      menu
    );
  }
});

bot.on("polling_error", (error) => {
  console.error("Ошибка Telegram:", error.message);
});

console.log("Бот запущен!");

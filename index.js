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
// ПОЛЬЗОВАТЕЛИ
// --------------------

function saveUser(user) {
  if (user.username) {
    users.set(user.username.toLowerCase(), user.id);
  }
}

// --------------------
// СТАРТ И ЛИЧНЫЕ ССЫЛКИ
// --------------------

bot.onText(/\/start(?:\s+(.*))?/, async (msg, match) => {
  const id = msg.from.id;
  const payload = match[1];

  saveUser(msg.from);

  if (payload && payload.startsWith("to_")) {
    const receiverId = Number(payload.slice(3));

    if (!receiverId || receiverId === id) {
      return bot.sendMessage(
        id,
        "Нельзя отправить сообщение самому себе.",
        menu
      );
    }

    states.set(id, {
      mode: "writing",
      receiver: receiverId
    });

    return bot.sendMessage(
      id,
      "Привет! 👋\n\nТы можешь отправить другу анонимное сообщение.\n\nНапиши текст или отправь фото, видео, стикер либо видеосообщение (кружок).\n\nТвою личность получатель не увидит. ❤️",
      menu
    );
  }

  states.delete(id);

  return bot.sendMessage(
    id,
    "Привет! 👋\nДобро пожаловать в анонимный бот!\n\nВыбери действие в меню.",
    menu
  );
});

// --------------------
// ОТПРАВКА АНОНИМНЫХ СООБЩЕНИЙ
// --------------------

async function sendAnonymousMessage(msg, receiverId) {
  const senderId = msg.from.id;
  const currentMessageId = messageCounter++;

  try {
    await bot.copyMessage(
      receiverId,
      senderId,
      msg.message_id,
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

    messages.set(currentMessageId, {
      sender: senderId,
      receiver: receiverId
    });

    states.delete(senderId);

    return bot.sendMessage(
      senderId,
      "✅ Твоё анонимное сообщение отправлено!",
      menu
    );
  } catch (error) {
    console.error("Ошибка отправки:", error.message);

    return bot.sendMessage(
      senderId,
      "Не удалось отправить сообщение 😕\n\nВозможно, получатель ещё не запускал бота или запретил сообщения.",
      menu
    );
  }
}

// --------------------
// ОБРАБОТКА СООБЩЕНИЙ И КНОПОК
// --------------------

bot.on("message", async (msg) => {
  if (msg.text && msg.text.startsWith("/start")) return;

  const id = msg.from.id;
  const text = msg.text ? msg.text.trim() : "";

  saveUser(msg.from);

  // МОЯ ССЫЛКА
  if (text === "🔗 Моя ссылка") {
    states.delete(id);

    try {
      const me = await bot.getMe();
      const link = `https://t.me/${me.username}?start=to_${id}`;

      return bot.sendMessage(
        id,
        `Вот твоя ссылка на анонимные сообщения 👇\n\n🔗 ${link}\n\nПрикрепляй её в своих социальных сетях, чтобы люди могли отправлять тебе анонимные сообщения!`,
        menu
      );
    } catch (error) {
      console.error(error);
      return bot.sendMessage(id, "Не удалось создать ссылку.", menu);
    }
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

  // ОТПРАВИТЬ СООБЩЕНИЕ
  if (text === "✉️ Отправить сообщение") {
    states.set(id, { mode: "username" });

    return bot.sendMessage(
      id,
      "Напиши username друга (например @username).\n\nИли перейди по личной ссылке друга и отправь ему текст, фото, видео, стикер или кружок.",
      menu
    );
  }

  const state = states.get(id);

  // ПОИСК ПО USERNAME
  if (state && state.mode === "username") {
    if (!text) {
      return bot.sendMessage(
        id,
        "Сначала напиши username друга, например @username.",
        menu
      );
    }

    const username = text.replace(/^@/, "").toLowerCase();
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
      "Теперь отправь сообщение другу.\n\nМожно написать текст или отправить фото, видео, стикер либо кружок.",
      menu
    );
  }

  // ОТПРАВКА ТЕКСТА ИЛИ МЕДИА
  if (state && state.mode === "writing") {
    return sendAnonymousMessage(msg, state.receiver);
  }

  return bot.sendMessage(
    id,
    "Выбери действие в меню 👇",
    menu
  );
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
  for (const [a, b, c] of WIN_LINES) {
    if (
      board[a] &&
      board[a] === board[b] &&
      board[a] === board[c]
    ) {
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
  let move = findWinningMove(board, "O");
  if (move !== null) return move;

  move = findWinningMove(board, "X");
  if (move !== null) return move;

  if (board[4] === null) return 4;

  const corners = [0, 2, 6, 8].filter(i => board[i] === null);

  if (corners.length) {
    return corners[Math.floor(Math.random() * corners.length)];
  }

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

  if (messageId) {
    return bot.editMessageText(
      gameText(board),
      {
        chat_id: id,
        message_id: messageId,
        reply_markup: gameKeyboard(board)
      }
    );
  }

  return bot.sendMessage(
    id,
    gameText(board),
    {
      reply_markup: gameKeyboard(board)
    }
  );
}

// --------------------
// КНОПКИ ИГРЫ И ОТВЕТЫ
// --------------------

bot.on("callback_query", async (query) => {
  const id = query.from.id;
  const data = query.data;
  const messageId = query.message.message_id;

  // ЗАНЯТАЯ КЛЕТКА
  if (data === "ttt_used") {
    return bot.answerCallbackQuery(query.id, {
      text: "Эта клетка уже занята!"
    });
  }

  // НОВАЯ ИГРА
  if (data === "ttt_new") {
    await bot.answerCallbackQuery(query.id);
    return startGame(id, messageId);
  }

  // ВЫХОД ИЗ ИГРЫ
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

  // ХОД В ИГРЕ
  if (data.startsWith("ttt_")) {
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
        text: "Эта клетка уже занята!"
      });
    }

    await bot.answerCallbackQuery(query.id);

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
      gameText(board),
      {
        chat_id: id,
        message_id: messageId,
        reply_markup: gameKeyboard(board)
      }
    );
  }

  // ОТВЕТ НА АНОНИМНОЕ СООБЩЕНИЕ
  if (data && data.startsWith("reply_")) {
    const originalId = Number(data.slice(6));
    const original = messages.get(originalId);

    await bot.answerCallbackQuery(query.id);

    if (!original || original.receiver !== id) {
      return bot.sendMessage(
        id,
        "Не удалось найти это сообщение.",
        menu
      );
    }

    states.set(id, {
      mode: "writing",
      receiver: original.sender
    });

    return bot.sendMessage(
      id,
      "Напиши ответ или отправь фото, видео, стикер либо кружок. ❤️",
      menu
    );
  }
});

bot.on("polling_error", (error) => {
  console.error("Ошибка Telegram:", error.message);
});

console.log("Бот запущен!");

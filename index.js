const TelegramBot = require('node-telegram-bot-api');
const { Pool } = require('pg');
const crypto = require('crypto');

const TOKEN = process.env.BOT_TOKEN;
const DATABASE_URL = process.env.DATABASE_URL;

if (!TOKEN || !DATABASE_URL) {
  throw new Error('Не найдены BOT_TOKEN или DATABASE_URL в Railway Variables');
}

const bot = new TelegramBot(TOKEN, { polling: true });

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: DATABASE_URL.includes('localhost')
    ? false
    : { rejectUnauthorized: false }
});

const states = new Map();
const games = new Map();

let botUsername = '';

const menu = {
  reply_markup: {
    keyboard: [
      [{ text: '✉️ Отправить сообщение' }],
      [{ text: '🔗 Моя ссылка' }],
      [{ text: '🎮 Играть' }],
      [{ text: '🚫 Заблокированные' }],
      [{ text: '⚠️ Сообщить о проблеме' }]
    ],
    resize_keyboard: true
  }
};

async function initDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      telegram_id BIGINT PRIMARY KEY,
      username TEXT,
      first_name TEXT,
      link_token TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS telegram_id BIGINT,
    ADD COLUMN IF NOT EXISTS username TEXT,
    ADD COLUMN IF NOT EXISTS first_name TEXT,
    ADD COLUMN IF NOT EXISTS link_token TEXT,
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()
  `);

  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS users_telegram_id_idx
    ON users(telegram_id)
  `);

  await pool.query(`
    UPDATE users
    SET link_token = md5(random()::text || clock_timestamp()::text)
    WHERE link_token IS NULL
  `);

  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS users_link_token_idx
    ON users(link_token)
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS messages (
      id BIGSERIAL PRIMARY KEY,
      sender_id BIGINT,
      receiver_id BIGINT,
      sender_username TEXT,
      sender_first_name TEXT,
      copied_message_id INTEGER,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`
    ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS sender_id BIGINT,
    ADD COLUMN IF NOT EXISTS receiver_id BIGINT,
    ADD COLUMN IF NOT EXISTS sender_username TEXT,
    ADD COLUMN IF NOT EXISTS sender_first_name TEXT,
    ADD COLUMN IF NOT EXISTS copied_message_id INTEGER,
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()
  `);

  // Перенос старых значений в новые столбцы.
  await pool.query(`
    UPDATE messages
    SET sender_id = sender
    WHERE sender_id IS NULL
  `);

  await pool.query(`
    UPDATE messages
    SET receiver_id = receiver
    WHERE receiver_id IS NULL
  `);

  // Старые столбцы больше не должны мешать новым записям.
  await pool.query(`
    ALTER TABLE messages
    ALTER COLUMN sender DROP NOT NULL
  `).catch(() => {});

  await pool.query(`
    ALTER TABLE messages
    ALTER COLUMN receiver DROP NOT NULL
  `).catch(() => {});

  await pool.query(`
    CREATE INDEX IF NOT EXISTS messages_receiver_idx
    ON messages(receiver_id)
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS blocks (
      blocker_id BIGINT NOT NULL,
      blocked_id BIGINT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (blocker_id, blocked_id)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS reveal_cooldowns (
      user_id BIGINT PRIMARY KEY,
      last_revealed_at TIMESTAMPTZ NOT NULL
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS rate_limits (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  console.log('База данных готова');
}

async function saveUser(from) {
  const token = crypto.randomBytes(24).toString('hex');

  const result = await pool.query(`
    INSERT INTO users
      (telegram_id, username, first_name, link_token)
    VALUES ($1, $2, $3, $4)
    ON CONFLICT (telegram_id)
    DO UPDATE SET
      username = COALESCE(EXCLUDED.username, users.username),
      first_name = COALESCE(EXCLUDED.first_name, users.first_name)
    RETURNING *
  `, [
    from.id,
    from.username || null,
    from.first_name || null,
    token
  ]);

  return result.rows[0];
}

async function getUser(id) {
  const result = await pool.query(
    'SELECT * FROM users WHERE telegram_id = $1',
    [id]
  );
  return result.rows[0];
}

async function sendMainMenu(id, text = 'Выбери действие:') {
  await bot.sendMessage(id, text, menu);
}

async function checkBlocked(senderId, receiverId) {
  const result = await pool.query(`
    SELECT 1 FROM blocks
    WHERE blocker_id = $1 AND blocked_id = $2
  `, [receiverId, senderId]);

  return result.rowCount > 0;
}

async function checkRateLimit(userId) {
  await pool.query(`
    DELETE FROM rate_limits
    WHERE created_at < NOW() - INTERVAL '2 minutes'
  `);

  const result = await pool.query(`
    SELECT COUNT(*)::int AS total
    FROM rate_limits
    WHERE user_id = $1
      AND created_at > NOW() - INTERVAL '1 minute'
  `, [userId]);

  if (result.rows[0].total >= 5) {
    return false;
  }

  await pool.query(
    'INSERT INTO rate_limits (user_id) VALUES ($1)',
    [userId]
  );

  return true;
}

async function deliverMessage(senderId, receiverId, sourceMessageId) {
  if (senderId === receiverId) {
    await bot.sendMessage(senderId, 'Нельзя отправить сообщение самому себе.');
    return false;
  }

  const receiver = await getUser(receiverId);

  if (!receiver) {
    await bot.sendMessage(senderId, 'Этот пользователь ещё не запускал бота.');
    return false;
  }

  if (await checkBlocked(senderId, receiverId)) {
    await bot.sendMessage(senderId, 'Этот пользователь запретил тебе отправлять сообщения.');
    return false;
  }

  if (!(await checkRateLimit(senderId))) {
    await bot.sendMessage(senderId, 'Слишком много сообщений. Подожди немного.');
    return false;
  }

  const sender = await getUser(senderId);

  const saved = await pool.query(`
    INSERT INTO messages
      (sender_id, receiver_id, sender_username, sender_first_name)
    VALUES ($1, $2, $3, $4)
    RETURNING id
  `, [
    senderId,
    receiverId,
    sender?.username || null,
    sender?.first_name || null
  ]);

  const messageId = saved.rows[0].id;

  try {
    const copied = await bot.copyMessage(
      receiverId,
      senderId,
      sourceMessageId,
      {
        reply_markup: {
          inline_keyboard: [
            [
              { text: '↩️ Ответить', callback_data: `reply_${messageId}` }
            ],
            [
              { text: '👁 Раскрыть личность', callback_data: `reveal_${messageId}` },
              { text: '🚫 Заблокировать', callback_data: `block_${messageId}` }
            ]
          ]
        }
      }
    );

    await pool.query(
      'UPDATE messages SET copied_message_id = $1 WHERE id = $2',
      [copied.message_id, messageId]
    );

    await bot.sendMessage(senderId, '✅ Сообщение отправлено анонимно!');
    return true;

  } catch (error) {
    await pool.query('DELETE FROM messages WHERE id = $1', [messageId]);
    console.error('Ошибка отправки:', error.message);
    await bot.sendMessage(senderId, 'Не получилось отправить сообщение. Попробуй ещё раз.');
    return false;
  }
}

async function startSendingByUsername(id) {
  states.set(id, { type: 'username' });
  await bot.sendMessage(id, 'Введи username получателя, например @username:');
}

async function revealSender(userId, messageId) {
  const result = await pool.query(
    'SELECT * FROM messages WHERE id = $1',
    [messageId]
  );

  const message = result.rows[0];

  if (!message || String(message.receiver_id) !== String(userId)) {
    await bot.sendMessage(userId, 'Это сообщение тебе недоступно.');
    return;
  }

  const cooldown = await pool.query(`
    INSERT INTO reveal_cooldowns (user_id, last_revealed_at)
    VALUES ($1, NOW())
    ON CONFLICT (user_id)
    DO UPDATE SET last_revealed_at = NOW()
    WHERE reveal_cooldowns.last_revealed_at
      <= NOW() - INTERVAL '3 hours'
    RETURNING user_id
  `, [userId]);

  if (cooldown.rowCount === 0) {
    const remaining = await pool.query(`
      SELECT GREATEST(
        0,
        EXTRACT(EPOCH FROM (
          last_revealed_at + INTERVAL '3 hours' - NOW()
        ))::int
      ) AS seconds
      FROM reveal_cooldowns
      WHERE user_id = $1
    `, [userId]);

    const seconds = remaining.rows[0]?.seconds || 0;
    const minutes = Math.ceil(seconds / 60);

    await bot.sendMessage(
      userId,
      `Раскрыть личность снова можно через ${minutes} мин.`
    );
    return;
  }

  const username = message.sender_username
    ? '@' + message.sender_username
    : 'username не указан';

  const firstName = message.sender_first_name || 'Неизвестно';

  await bot.sendMessage(
    userId,
    `👁 Информация об отправителе:\nИмя: ${firstName}\nUsername: ${username}\nID: ${message.sender_id}`
  );
}

async function blockSender(userId, messageId) {
  const result = await pool.query(
    'SELECT * FROM messages WHERE id = $1',
    [messageId]
  );

  const message = result.rows[0];

  if (!message || String(message.receiver_id) !== String(userId)) {
    await bot.sendMessage(userId, 'Сообщение не найдено.');
    return;
  }

  await pool.query(`
    INSERT INTO blocks (blocker_id, blocked_id)
    VALUES ($1, $2)
    ON CONFLICT DO NOTHING
  `, [userId, message.sender_id]);

  await bot.sendMessage(userId, '🚫 Пользователь заблокирован.');
}

async function showBlocked(id) {
  const result = await pool.query(`
    SELECT b.blocked_id, u.username, u.first_name
    FROM blocks b
    LEFT JOIN users u ON u.telegram_id = b.blocked_id
    WHERE b.blocker_id = $1
    ORDER BY b.created_at DESC
  `, [id]);

  if (!result.rows.length) {
    await bot.sendMessage(id, 'У тебя пока нет заблокированных пользователей.');
    return;
  }

  const buttons = result.rows.map(user => [{
    text: `Разблокировать ${user.username ? '@' + user.username : user.first_name || user.blocked_id}`,
    callback_data: `unblock_${user.blocked_id}`
  }]);

  await bot.sendMessage(id, 'Список заблокированных:', {
    reply_markup: { inline_keyboard: buttons }
  });
}

// Крестики-нолики против компьютера.

function winner(board) {
  const lines = [
    [0, 1, 2], [3, 4, 5], [6, 7, 8],
    [0, 3, 6], [1, 4, 7], [2, 5, 8],
    [0, 4, 8], [2, 4, 6]
  ];

  for (const [a, b, c] of lines) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return board[a];
    }
  }

  return board.every(Boolean) ? 'draw' : null;
}

function gameKeyboard(board, userId) {
  const buttons = [];

  for (let i = 0; i < 9; i += 3) {
    buttons.push(
      [0, 1, 2].map(offset => {
        const index = i + offset;
        return {
          text: board[index] || '⬜',
          callback_data: `game_${userId}_${index}`
        };
      })
    );
  }

  return { inline_keyboard: buttons };
}

async function startGame(id) {
  const board = Array(9).fill('');
  games.set(id, board);

  await bot.sendMessage(id, '🎮 Крестики-нолики!\nТы играешь за ❌, компьютер — за ⭕.', {
    reply_markup: gameKeyboard(board, id)
  });
}

async function gameMove(userId, index, query) {
  const board = games.get(userId);

  if (!board || board[index] || winner(board)) {
    await bot.answerCallbackQuery(query.id, {
      text: 'Эта игра уже завершена или ход недоступен.'
    });
    return;
  }

  board[index] = '❌';

  let result = winner(board);

  if (!result) {
    const empty = board
      .map((value, i) => value ? -1 : i)
      .filter(i => i !== -1);

    if (empty.length) {
      board[empty[Math.floor(Math.random() * empty.length)]] = '⭕';
    }

    result = winner(board);
  }

  games.set(userId, board);

  let text = 'Твой ход: ❌';

  if (result === '❌') text = '🎉 Ты победил!';
  if (result === '⭕') text = '🤖 Компьютер победил!';
  if (result === 'draw') text = '🤝 Ничья!';

  await bot.editMessageText(text, {
    chat_id: query.message.chat.id,
    message_id: query.message.message_id,
    reply_markup: result
      ? {
          inline_keyboard: [[
            { text: '🔄 Новая игра', callback_data: 'newgame' }
          ]]
        }
      : gameKeyboard(board, userId)
  });

  if (result) games.delete(userId);

  await bot.answerCallbackQuery(query.id);
}

// Команда запуска и личные ссылки.

bot.onText(/\/start(?:\s+(.+))?/, async (msg, match) => {
  try {
    const user = await saveUser(msg.from);
    const payload = (match[1] || '').trim();

    if (payload.startsWith('u_')) {
      const token = payload.slice(2);

      const result = await pool.query(
        'SELECT telegram_id FROM users WHERE link_token = $1',
        [token]
      );

      if (!result.rows.length) {
        await sendMainMenu(msg.chat.id, 'Ссылка недействительна. Выбери действие:');
        return;
      }

      const receiverId = result.rows[0].telegram_id;

      if (String(receiverId) === String(msg.from.id)) {
        await sendMainMenu(msg.chat.id, 'Это твоя личная ссылка. Отправь её друзьям!');
        return;
      }

      states.set(msg.from.id, {
        type: 'send',
        receiverId
      });

      await bot.sendMessage(
        msg.chat.id,
        'Привет! Напиши сообщение или отправь другу стикер, фото, видео или кружок!'
      );

      return;
    }

    // Поддержка старых ссылок формата to_123456.
    if (payload.startsWith('to_')) {
      const receiverId = Number(payload.slice(3));

      if (Number.isSafeInteger(receiverId) && receiverId > 0) {
        states.set(msg.from.id, { type: 'send', receiverId });
        await bot.sendMessage(msg.chat.id, 'Привет! Напиши анонимное сообщение или отправь медиа.');
        return;
      }
    }

    await sendMainMenu(msg.chat.id, 'Привет! Добро пожаловать в бот анонимных сообщений.');
  } catch (error) {
    console.error('Ошибка /start:', error);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка. Попробуй позже.');
  }
});

// Обработка кнопок.

bot.on('callback_query', async query => {
  const userId = query.from.id;
  const data = query.data || '';

  try {
    if (data.startsWith('reply_')) {
      const messageId = Number(data.slice(6));

      const result = await pool.query(
        'SELECT * FROM messages WHERE id = $1',
        [messageId]
      );

      const message = result.rows[0];

      if (!message || String(message.receiver_id) !== String(userId)) {
        await bot.answerCallbackQuery(query.id, { text: 'Сообщение не найдено.' });
        return;
      }

      states.set(userId, {
        type: 'send',
        receiverId: message.sender_id
      });

      await bot.answerCallbackQuery(query.id);
      await bot.sendMessage(userId, '↩️ Напиши ответ или отправь фото, видео, стикер или кружок.');
      return;
    }

    if (data.startsWith('reveal_')) {
      await bot.answerCallbackQuery(query.id);
      await revealSender(userId, Number(data.slice(7)));
      return;
    }

    if (data.startsWith('block_')) {
      await bot.answerCallbackQuery(query.id);
      await blockSender(userId, Number(data.slice(6)));
      return;
    }

    if (data.startsWith('unblock_')) {
      const blockedId = Number(data.slice(8));

      await pool.query(
        'DELETE FROM blocks WHERE blocker_id = $1 AND blocked_id = $2',
        [userId, blockedId]
      );

      await bot.answerCallbackQuery(query.id, { text: 'Пользователь разблокирован.' });
      await showBlocked(userId);
      return;
    }

    if (data === 'newgame') {
      await bot.answerCallbackQuery(query.id);
      await startGame(userId);
      return;
    }

    if (data.startsWith('game_')) {
      const parts = data.split('_');
      const gameOwner = Number(parts[1]);
      const index = Number(parts[2]);

      if (gameOwner !== userId || !Number.isInteger(index) || index < 0 || index > 8) {
        await bot.answerCallbackQuery(query.id, { text: 'Это не твоя игра.' });
        return;
      }

      await gameMove(userId, index, query);
      return;
    }

    await bot.answerCallbackQuery(query.id);

  } catch (error) {
    console.error('Ошибка кнопки:', error);
    await bot.answerCallbackQuery(query.id, {
      text: 'Произошла ошибка. Попробуй ещё раз.'
    }).catch(() => {});
  }
});

// Основная обработка сообщений.

bot.on('message', async msg => {
  try {
    if (!msg.from || msg.from.is_bot) return;
    if (msg.text && msg.text.startsWith('/start')) return;

    const id = msg.from.id;

    await saveUser(msg.from);

    if (msg.text === '✉️ Отправить сообщение') {
      await startSendingByUsername(id);
      return;
    }

    if (msg.text === '🔗 Моя ссылка') {
      const user = await getUser(id);
      const link = `https://t.me/${botUsername}?start=u_${user.link_token}`;

      await bot.sendMessage(
        id,
        `Вот твоя ссылка на анонимные сообщения.\nПрикрепляй её в соцсетях, чтобы тебе могли писать:\n\n${link}`,
        menu
      );
      return;
    }

    if (msg.text === '🎮 Играть') {
      await startGame(id);
      return;
    }

    if (msg.text === '🚫 Заблокированные') {
      await showBlocked(id);
      return;
    }

    if (msg.text === '⚠️ Сообщить о проблеме') {
      await bot.sendMessage(id, 'Если у тебя возникла проблема, напиши владельцу бота: @S1nvj', menu);
      return;
    }

    const state = states.get(id);

    if (!state) {
      await sendMainMenu(id, 'Выбери действие в меню ниже.');
      return;
    }

    if (state.type === 'username') {
      if (!msg.text || !msg.text.trim().startsWith('@')) {
        await bot.sendMessage(id, 'Введи username текстом, например @username.');
        return;
      }

      const username = msg.text.trim().replace(/^@/, '').toLowerCase();

      const result = await pool.query(`
        SELECT telegram_id
        FROM users
        WHERE LOWER(username) = $1
        LIMIT 1
      `, [username]);

      if (!result.rows.length) {
        await bot.sendMessage(
          id,
          'Пользователь не найден. Он должен хотя бы один раз запустить этого бота.'
        );
        return;
      }

      const receiverId = result.rows[0].telegram_id;

      if (String(receiverId) === String(id)) {
        await bot.sendMessage(id, 'Нельзя отправить сообщение самому себе.');
        return;
      }

      states.set(id, {
        type: 'send',
        receiverId
      });

      await bot.sendMessage(id, 'Теперь отправь сообщение, фото, видео, стикер или кружок.');
      return;
    }

    if (state.type === 'send') {
      const success = await deliverMessage(
        id,
        Number(state.receiverId),
        msg.message_id
      );

      if (success) {
        states.delete(id);
        await sendMainMenu(id);
      }

      return;
    }

  } catch (error) {
    console.error('Ошибка обработки сообщения:', error);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка. Попробуй ещё раз.');
  }
});

// Запуск.

async function main() {
  await initDatabase();

  const me = await bot.getMe();
  botUsername = me.username;

  console.log(`Бот @${botUsername} запущен`);
}

main().catch(error => {
  console.error('Ошибка запуска:', error);
  process.exit(1);
});

process.on('unhandledRejection', error => {
  console.error('Unhandled rejection:', error);
});

const cooldown = await db.query(
        INSERT INTO reveal_cooldowns(user_id, last_revealed_at)
         VALUES($1, NOW())
         ON CONFLICT(user_id)
         DO UPDATE SET last_revealed_at = NOW()
         WHERE reveal_cooldowns.last_revealed_at
           <= NOW() - INTERVAL '3 hours'
         RETURNING user_id,
        [id]
      );

      if (cooldown.rows.length === 0) {
        return bot.answerCallbackQuery(query.id, {
          text: "Можно раскрывать отправителя только раз в 3 часа."
        });
      }

      await bot.answerCallbackQuery(query.id, {
        text: "Отправитель раскрыт!"
      });

      const sender = result.rows[0];

      if (sender.username) {
        return bot.sendMessage(
          id,
          "👤 Username отправителя: @" + sender.username
        );
      }

      return bot.sendMessage(
        id,
        "У отправителя нет публичного username."
      );
    }

    await bot.answerCallbackQuery(query.id);

  } catch (error) {
    console.error("Ошибка кнопки:", error);

    await bot.answerCallbackQuery(query.id, {
      text: "Произошла ошибка."
    }).catch(() => {});
  }
});

// ===== ЗАПУСК =====

async function start() {
  if (!process.env.BOT_TOKEN) {
    throw new Error("Нет BOT_TOKEN");
  }

  if (!process.env.DATABASE_URL) {
    throw new Error("Нет DATABASE_URL");
  }

  await init();
  await bot.deleteWebHook();
  await bot.startPolling();

  console.log("Бот успешно запущен!");
}

start().catch((error) => {
  console.error("Ошибка запуска:", error);
  process.exit(1);
});

process.on("SIGTERM", async () => {
  await bot.stopPolling();
  await db.end();
  process.exit(0);
});
const cooldown = await db.query(
        INSERT INTO reveal_cooldowns(user_id, last_revealed_at)
         VALUES($1, NOW())
         ON CONFLICT(user_id)
         DO UPDATE SET last_revealed_at = NOW()
         WHERE reveal_cooldowns.last_revealed_at
           <= NOW() - INTERVAL '3 hours'
         RETURNING user_id,
        [id]
      );

      if (cooldown.rows.length === 0) {
        return bot.answerCallbackQuery(query.id, {
          text: "Можно раскрывать отправителя только раз в 3 часа."
        });
      }

      await bot.answerCallbackQuery(query.id, {
        text: "Отправитель раскрыт!"
      });

      const sender = result.rows[0];

      if (sender.username) {
        return bot.sendMessage(
          id,
          "👤 Username отправителя: @" + sender.username
        );
      }

      return bot.sendMessage(
        id,
        "У отправителя нет публичного username."
      );
    }

    await bot.answerCallbackQuery(query.id);

  } catch (error) {
    console.error("Ошибка кнопки:", error);

    await bot.answerCallbackQuery(query.id, {
      text: "Произошла ошибка."
    }).catch(() => {});
  }
});

// ===== ЗАПУСК =====

async function start() {
  if (!process.env.BOT_TOKEN) {
    throw new Error("Нет BOT_TOKEN");
  }

  if (!process.env.DATABASE_URL) {
    throw new Error("Нет DATABASE_URL");
  }

  await init();
  await bot.deleteWebHook();
  await bot.startPolling();

  console.log("Бот успешно запущен!");
}

start().catch((error) => {
  console.error("Ошибка запуска:", error);
  process.exit(1);
});

process.on("SIGTERM", async () => {
  await bot.stopPolling();
  await db.end();
  process.exit(0);
});

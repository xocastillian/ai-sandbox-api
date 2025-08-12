import { Injectable, Logger } from '@nestjs/common';
import { LlmService } from '../llm/llm.service';
import { PrismaService } from '../prisma/prisma.service';
import { EmbeddingsService } from 'src/embeddings/embeddings.service';
import { ChatRole } from '@prisma/client';
import { system } from 'src/constants';
import { SearchHit, ToolName } from 'src/types';
import {
  CreateArticleArgs,
  DeleteArticleArgs,
  GetByIdArgs,
  GetLatestArgs,
  parseToolArgs,
  SearchArgs,
  UpdateArticleArgs,
} from 'src/schemas/schemas';
import {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources';

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null; // Проверка, что значение — это непустой объект
}

function isSearchHit(v: unknown): v is SearchHit {
  if (!isRecord(v)) return false; // Сначала убеждаемся, что это объект
  return typeof v.id === 'number' && typeof v.score === 'number'; // Минимальная валидация структуры SearchHit
}

function pickSelected(
  steps: Array<{ name: string; result?: unknown }>,
): { id: number; score: number } | null {
  const firstSearch = steps.find((s) => s.name === 'searchArticles'); // Находим первый шаг searchArticles
  if (!firstSearch) return null; // Если поиска не было — возвращаем null
  const r = firstSearch.result;
  if (!Array.isArray(r) || r.length === 0) return null; // Если результатов нет — null
  const hit = r[0] as SearchHit; // Берём первый элемент
  return isSearchHit(hit) ? { id: hit.id, score: hit.score } : null; // Если структура корректная — возвращаем id и score
}

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  constructor(
    private readonly llm: LlmService, // Инжектим клиент LLM; без него не сможем вызывать OpenAI.
    private readonly db: PrismaService, // Инжектим Prisma; без него не получим статьи из Postgres.
    private readonly embeddings: EmbeddingsService, // Инжектим Embeddings; без него не сможем работать с векторами.
  ) {}

  // Возвращает полную сессию с отсортированными сообщениями
  private async loadSessionWithMessages(sessionId: string) {
    return this.db.chatSession.findUnique({
      where: { id: sessionId },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            sessionId: true,
            role: true,
            content: true,
            toolCallId: true,
            toolName: true,
            createdAt: true,
          },
        },
      },
    });
  }

  // --------- МАППИНГ РОЛЕЙ + ПОДГРУЗКА ИСТОРИИ ИЗ БД ---------
  // Переводим ChatRole (enum Prisma) в роли OpenAI для истории
  private toOpenAIRole(role: ChatRole): 'user' | 'assistant' | null {
    if (role === ChatRole.user) return 'user';
    if (role === ChatRole.assistant) return 'assistant';
    return null; // tool/system в историю диалога для модели не подмешиваем
  }

  // Забираем последние N сообщений (user/assistant) по сессии и маппим в формат OpenAI
  private async loadHistoryMessages(
    sessionId: string,
    limit = 20,
  ): Promise<ChatCompletionMessageParam[]> {
    const rows = await this.db.chatMessage.findMany({
      where: {
        sessionId,
        role: { in: [ChatRole.user, ChatRole.assistant] },
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: { role: true, content: true },
    });

    // rows сейчас в порядке DESC; для модели нужен хронологический порядок
    const ordered = rows.reverse();

    const mapped: ChatCompletionMessageParam[] = ordered
      .map((m) => {
        const r = this.toOpenAIRole(m.role);
        if (!r) return null;
        return { role: r, content: m.content } as ChatCompletionMessageParam;
      })
      .filter((x): x is ChatCompletionMessageParam => x !== null);

    return mapped;
  }

  // --------- СЕССИИ: создать/получить ---------
  // Если sessionId передан и сессия существует — используем её.
  // Иначе создаём новую запись и возвращаем её id.
  private async ensureSession(sessionId?: string): Promise<string> {
    if (sessionId) {
      const exists = await this.db.chatSession.findUnique({
        where: { id: sessionId },
      });
      if (exists) return sessionId;
      // если id передали, но такой сессии нет — всё равно создадим новую
    }
    const created = await this.db.chatSession.create({ data: {} });
    return created.id;
  }

  // --------- ОПИСАНИЕ ИНСТРУМЕНТОВ (FUNCTION CALLING) ---------
  // Эти "tools" мы даём модели — она может выбрать, какой вызвать и с какими аргументами.
  private tools: ChatCompletionTool[] = [
    {
      type: 'function', // Сообщаем модели, что это функция (tool); без type модель не поймёт формат.
      function: {
        name: 'getLatestArticles', // Имя инструмента (ключ для вызова); без него модель не сможет сослаться на функцию.
        description: 'Вернуть последние статьи', // Подсказка для модели, когда этот инструмент использовать; без описания хуже выбор tool.
        parameters: {
          type: 'object', // Сигнализируем JSON-схему параметров; без схемы модель будет хуже формировать аргументы.
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: 20, default: 5 }, // Описание поля limit; без него модель может присылать строки/вне диапазона.
          },
          required: [], // Нет обязательных полей; без этого модель могла бы считать limit обязательным.
        },
      },
    },

    {
      type: 'function',
      function: {
        name: 'getArticleById',
        description: 'Вернуть статью по id',
        parameters: {
          type: 'object',
          properties: { id: { type: 'integer', minimum: 1 } },
          required: ['id'], // id обязателен; без этого модель может забыть его передать → упадём на валидации/БД.
        },
      },
    },

    {
      type: 'function',
      function: {
        name: 'searchArticles',
        description: 'Семантический поиск статей по естественному запросу',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            limit: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
          },
          required: ['query'],
        },
      },
    },

    {
      type: 'function',
      function: {
        name: 'createArticle',
        description:
          'Создать новую статью в базе. Используй, когда пользователь просит “создай/добавь статью…”. Требуются title и content.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string', minLength: 1, maxLength: 200 },
            content: { type: 'string', minLength: 1 },
            published: { type: 'boolean' },
          },
          required: ['title', 'content'],
        },
      },
    },

    {
      type: 'function',
      function: {
        name: 'updateArticle',
        description:
          'Обновить статью по id. Передай одно или несколько полей: title, content, published.',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'integer', minimum: 1 },
            title: { type: 'string', minLength: 1, maxLength: 200 },
            content: { type: 'string', minLength: 1 },
            published: { type: 'boolean' },
          },
          required: ['id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'deleteArticle',
        description: 'Удалить статью по id.',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'integer', minimum: 1 },
          },
          required: ['id'],
        },
      },
    },
  ];

  // --------- РЕАЛИЗАЦИЯ ИНСТРУМЕНТОВ НА БЭКЕНДЕ ---------
  // ВАЖНО: Модель НЕ ходит в БД. Она лишь выбирает инструмент и аргументы,
  // а мы здесь исполняем реальное действие и возвращаем результат как JSON-строку.
  private async callTool(
    name: ToolName, // Сужаем имя к допустимому юниону; без сужения можно случайно принять несуществующий tool.
    args: unknown, // Принимаем unknown (не any), чтобы заставить валидировать через Zod; без этого ESLint/TS ругаются и возникают риски.
  ): Promise<string> {
    // Возвращаем строку (ожидает OpenAI для role: 'tool'); без строки SDK может не принять сообщение.
    switch (name) {
      case 'getLatestArticles': {
        const { limit } = GetLatestArgs.parse(args); // Валидируем и нормализуем аргументы; без parse можно получить некорректный limit и сломать запрос.
        const rows = await this.db.article.findMany({
          // Достаём последние статьи из БД; без этого tool не выполняет свою бизнес-логику.
          orderBy: { createdAt: 'desc' }, // Сортировка по дате; без неё порядок будет произвольным.
          take: limit, // Ограничиваем количество; без этого модель получит слишком много данных → растёт токен-бюджет.
          select: {
            id: true,
            title: true,
            published: true,
            createdAt: true,
            content: true,
          }, // Выдаём только нужные поля; без select тянем лишние данные → лишние токены.
        });

        return JSON.stringify(rows); // Преобразуем в строку для role:'tool'; без JSON.stringify модель не увидит данные.
      }

      case 'getArticleById': {
        const { id } = GetByIdArgs.parse(args); // Валидируем id; без этого возможны NaN/строки/отрицательные значения.
        const row = await this.db.article.findUnique({
          // Достаём конкретную статью; без этого tool не вернёт данные по id.
          where: { id }, // Фильтр по ключу; без where запрос лишится смысла.
          select: {
            id: true,
            title: true,
            content: true,
            published: true,
            createdAt: true,
            updatedAt: true,
          }, // Ограничиваем поля; без select перетаскиваем лишнее → дороже по токенам.
        });

        return JSON.stringify(row ?? null); // Явно возвращаем null, если не найдено; без этого модель получит undefined и может сломать формат.
      }

      case 'searchArticles': {
        const { query, limit } = SearchArgs.parse(args);
        const hits = await this.embeddings.search(query, limit ?? 5);
        // Чтобы модель не захлебнулся токенами — чуть режем контент
        const trimmed = hits.map((h) => ({
          ...h,
          content: h.content ? h.content.slice(0, 800) : null,
        }));
        return JSON.stringify(trimmed);
      }

      case 'createArticle': {
        const { title, content, published } = CreateArticleArgs.parse(args);
        const row = await this.db.article.create({
          data: {
            title,
            content,
            published: published ?? false, // Prisma default тоже false, но задаём явно
          },
          select: {
            id: true,
            title: true,
            content: true,
            published: true,
            createdAt: true,
            updatedAt: true,
          },
        });

        const textForEmbedding = `${row.title}\n\n${row.content ?? ''}`.trim();
        if (textForEmbedding) {
          try {
            await this.embeddings.upsertArticle(row.id, textForEmbedding);
          } catch (err) {
            this.logger.error(
              `Не удалось проиндексировать статью ${row.id}: ${err instanceof Error ? err.message : err}`,
            );
          }
        }

        return JSON.stringify(row);
      }

      case 'updateArticle': {
        const { id, title, content, published } = UpdateArticleArgs.parse(args);

        const data: Record<string, unknown> = {};
        if (title !== undefined) data.title = title;
        if (content !== undefined) data.content = content;
        if (published !== undefined) data.published = published;

        if (Object.keys(data).length === 0) {
          return JSON.stringify({ error: 'NO_FIELDS' });
        }

        const row = await this.db.article.update({
          where: { id },
          data,
          select: {
            id: true,
            title: true,
            content: true,
            published: true,
            createdAt: true,
            updatedAt: true,
          },
        });

        if (title !== undefined || content !== undefined) {
          const textForEmbedding =
            `${row.title}\n\n${row.content ?? ''}`.trim();
          if (textForEmbedding) {
            try {
              await this.embeddings.upsertArticle(row.id, textForEmbedding);
            } catch (err) {
              this.logger.error(
                `Не удалось переиндексировать статью ${row.id}: ${
                  err instanceof Error ? err.message : err
                }`,
              );
            }
          }
        }

        return JSON.stringify(row);
      }

      case 'deleteArticle': {
        const { id } = DeleteArticleArgs.parse(args);

        try {
          await this.embeddings.deleteArticle(id);
        } catch (e) {
          this.logger.debug(
            `deleteArticle: vector delete skipped — ${(e as Error).message}`,
          );
        }

        try {
          await this.db.article.delete({ where: { id } });
          return JSON.stringify({ id, deleted: true });
        } catch (e) {
          this.logger.warn(
            `deleteArticle ${id} failed: ${(e as Error).message}`,
          );
          return JSON.stringify({ id, deleted: false, error: 'NOT_FOUND' });
        }
      }
    }
    return JSON.stringify({ error: 'unknown tool' }); // Запасной выход для неожиданных имён; без него функция может вернуться undefined.
  }

  // --------- ГЛАВНЫЙ МЕТОД ---------
  // Цикл: модель может вызвать цепочку инструментов (search → getById → ответ).
  // Это позволяет ассистенту сначала найти статью, затем достать её контент и уже после — сделать пересказ.
  async reply(message: string, sessionId?: string) {
    // --- СЕССИЯ + запись входящего сообщения пользователя ---
    const sid = await this.ensureSession(sessionId); // получаем/заводим сессию чата
    await this.db.chatMessage.create({
      data: {
        sessionId: sid,
        role: ChatRole.user, // сохраняем как enum — 'user'
        content: message, // оригинальный текст пользователя
      },
    });

    // Историю подтягиваем после записи текущего сообщения пользователем
    const history = await this.loadHistoryMessages(sid, 20);

    const messages: ChatCompletionMessageParam[] = [
      { role: 'system', content: system },
      ...history, // тут уже есть и текущее user‑сообщение
    ];

    // соберём для дебага, какие tool'ы были вызваны
    const usedTools: string[] = [];
    const steps: Array<{
      name: string;
      args: unknown;
      result?: unknown;
    }> = [];

    // максимум 6 шагов, чтобы не зациклиться
    for (let step = 0; step < 6; step++) {
      const resp = await this.llm.api.chat.completions.create({
        model: this.llm.model, // Выбранная модель; без корректной модели запрос упадёт/будет дороже/хуже quality.
        temperature: 0.2, // Низкая креативность → стабильнее выбор функций; без контроля модель может болтать лишнее.
        tools: this.tools, // Передаём описания инструментов; без них модель не сможет инициировать function calling.
        tool_choice: 'auto', // Разрешаем модели самой решать, вызывать tool или нет; без 'auto' tool может не вызываться.
        messages, // на каждом шаге даём полный контекст + tool-результаты с предыдущего шага
      });

      const msg = resp.choices[0]?.message;

      // ---------- если модель решила вызвать инструменты ----------
      if (msg?.tool_calls?.length) {
        messages.push(msg as ChatCompletionMessageParam); // важно: добавляем сам запрос на tool_calls в историю

        for (const tc of msg.tool_calls) {
          if (tc.type !== 'function') continue; // Отбрасываем не-функциональные tool'ы; без сужения тип tc.function может быть недоступен/упадёт типизация.

          const toolName = tc.function.name as ToolName;

          // безопасный парсинг + строгая валидация по имени инструмента
          const safeArgs = parseToolArgs(toolName, tc.function.arguments);

          const result = await this.callTool(toolName, safeArgs); // Выполняем реальную функцию (SQL); без этого модель не получит факты.

          let parsedResult: unknown;
          try {
            parsedResult = JSON.parse(result) as unknown;
          } catch {
            parsedResult = result;
          }

          usedTools.push(toolName); // лог вызванного инструмента
          steps.push({
            name: toolName,
            args: safeArgs,
            result: parsedResult,
          });

          messages.push({
            role: 'tool', // Тип сообщения для OpenAI: результат инструмента.
            tool_call_id: tc.id, // Связывает этот ответ с конкретным tool_call; без id модель не сопоставит данные.
            content: result, // Строка с JSON фактов; без content модель не увидит результата.
          });

          // сохраняем сообщение в БД
          await this.db.chatMessage.create({
            data: {
              sessionId: sid,
              role: ChatRole.tool,
              content: result,
              toolName,
              toolCallId: tc.id,
            },
          });
        }

        continue; // продолжаем цикл — теперь модель увидит ответы tool'ов и сможет запросить следующий tool или выдать финал
      }

      // ---------- финал: инструментов больше не нужно ----------
      const answer = msg?.content ?? '';

      const toolsFooter = `\n\n[Инструменты: ${
        usedTools.length
          ? Array.from(new Set(usedTools)).join(', ')
          : 'не использовались'
      }]`;

      const finalAnswer = answer + toolsFooter;

      await this.db.chatMessage.create({
        data: {
          sessionId: sid,
          role: ChatRole.assistant,
          content: finalAnswer,
        },
      });

      const selected = pickSelected(steps);
      const session = await this.loadSessionWithMessages(sid);

      return {
        answer: finalAnswer,
        usedTools,
        steps,
        debug: { selected },
        sessionId: sid,
        session,
      };
    }

    await this.db.chatMessage.create({
      data: {
        sessionId: sid,
        role: ChatRole.assistant,
        content: 'Извините, не удалось завершить запрос.',
      },
    });

    // ---------- фолбэк, если за 6 шагов не стабилизировалось ----------
    const selected = pickSelected(steps);
    const session = await this.loadSessionWithMessages(sid);

    const fallbackFooter = `\n\n[Инструменты: ${
      usedTools.length
        ? Array.from(new Set(usedTools)).join(', ')
        : 'не использовались'
    }]`;

    const fallbackAnswer =
      'Извините, не удалось завершить запрос.' + fallbackFooter;

    await this.db.chatMessage.create({
      data: {
        sessionId: sid,
        role: ChatRole.assistant,
        content: fallbackAnswer,
      },
    });

    return {
      answer: fallbackAnswer,
      usedTools,
      steps,
      debug: { selected },
      sessionId: sid,
      session,
    };
  }
}

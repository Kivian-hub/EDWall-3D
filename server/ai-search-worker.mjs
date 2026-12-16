import { installLocalSockets } from './local-sockets.mjs';
installLocalSockets();
import { availableParallelism } from 'node:os';
import { parentPort } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

const guide = [
  'Преобразуй поисковую фразу (на русском или английском) из реестра оборудования в один объект JSON.',
  'Ключ kind: pump — насос и оборудование для перекачивания жидкости; valve — клапан и',
  'запорная арматура; panel — электрический щит или распределительный шкаф; pipe — труба;',
  'fitting — фитинг; fan — вентилятор; sensor — датчик; tank — ёмкость; motor — двигатель;',
  'lamp — светильник; support — опора. Если класс не назван явно, определи его по назначению.',
  'Ключ module — номер или название модуля из запроса, status — запрошенный статус,',
  'pbs — код PBS, discipline — дисциплина, text — дополнительные слова из запроса.',
  'Используй только заданные или ясно подразумеваемые поля. Не добавляй условия от себя.',
  'Ответ — только JSON без комментариев.'
].join(' ');

const examples = [
  { role: 'user', content: 'Найди устройства, предназначенные для подачи и перекачки воды' },
  { role: 'assistant', content: '{"kind":"pump"}' },
  { role: 'user', content: 'Запорная арматура на модуле 07, которая ещё не готова' },
  { role: 'assistant', content: '{"kind":"valve","module":"07","status":"не готов"}' },
  { role: 'user', content: 'Шкафы с автоматами для распределения электроэнергии' },
  { role: 'assistant', content: '{"kind":"panel"}' },
  { role: 'user', content: 'Show isolation valves in module 03 with status ready' },
  { role: 'assistant', content: '{"kind":"valve","module":"03","status":"ready"}' },
  { role: 'user', content: 'Power distribution panels' },
  { role: 'assistant', content: '{"kind":"panel"}' }
];

let engine;
let queue = Promise.resolve();

async function interpret(query) {
  if (!engine) {
    engine = (async () => {
      let transformers;
      try {
        transformers = await import('@huggingface/transformers');
      } catch (error) {
        if (error?.code === 'ERR_MODULE_NOT_FOUND') {
          throw new Error('Optional local AI search requires @huggingface/transformers. Install it with: npm install --no-save @huggingface/transformers@3.8.1');
        }
        throw error;
      }
      const { env, pipeline } = transformers;
      env.allowRemoteModels = false;
      env.allowLocalModels = true;
      env.localModelPath = fileURLToPath(new URL('../data/models/', import.meta.url));
      env.useFSCache = false;
      return pipeline('text-generation', 'qwen3-0.6b', {
        device: 'cpu',
        dtype: 'q8',
        session_options: { intraOpNumThreads: Math.min(4, availableParallelism()), interOpNumThreads: 1 }
      });
    })().catch((error) => {
      engine = null;
      throw error;
    });
  }
  const generator = await engine;
  const prompt = generator.tokenizer.apply_chat_template([
    { role: 'system', content: guide }, ...examples, { role: 'user', content: query }
  ], { tokenize: false, add_generation_prompt: true, enable_thinking: false });
  const result = await generator(prompt, {
    max_new_tokens: 96,
    do_sample: false,
    return_full_text: false
  });
  return result[0].generated_text;
}

parentPort.on('message', ({ id, query }) => {
  queue = queue.then(async () => {
    try {
      parentPort.postMessage({ id, text: await interpret(query) });
    } catch (error) {
      parentPort.postMessage({ id, error: error.message });
    }
  });
});

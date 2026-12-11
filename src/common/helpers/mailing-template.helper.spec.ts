import {
  applyTemplateLinks,
  entitiesToHtml,
  stripCustomEmoji,
} from './mailing-template.helper';

const WHEEL = 'https://zabrat-bonus.space/HCs8Dk?b=RB';
const GROUP = 'https://t.me/+mKtX-iK4Y5s4MGFi';

describe('applyTemplateLinks', () => {
  it('ставит присланную ссылку вместо колеса, группу не трогает', () => {
    const own = 'https://example.com/rb?x=1';
    const res = applyTemplateLinks(
      'Жми ВАША ССЫЛКА или ССЫЛКА НА ГРУППУ',
      [],
      own,
    );
    expect(res.text).toBe(`Жми ${own} или ${GROUP}`);
  });

  it('заменяет плейсхолдеры и сдвигает entities после них', () => {
    // 🐼 — 2 UTF-16 юнита, как считает и Telegram
    const text = '🐼 Колесо: ССЫЛКА НА\nКОЛЕСО, группа: ССЫЛКА НА ГРУППУ 🐼';
    const tail = text.lastIndexOf('🐼');
    const res = applyTemplateLinks(text, [
      { type: 'custom_emoji', offset: 0, length: 2, custom_emoji_id: '1' },
      { type: 'underline', offset: 11, length: 16 }, // ровно на «ССЫЛКА НА\nКОЛЕСО»
      { type: 'bold', offset: 0, length: tail }, // накрывает оба плейсхолдера
      { type: 'custom_emoji', offset: tail, length: 2, custom_emoji_id: '2' },
    ]);

    expect(res.text).toBe(`🐼 Колесо: ${WHEEL}, группа: ${GROUP} 🐼`);
    const at = (e: { offset: number; length: number }) =>
      res.text.slice(e.offset, e.offset + e.length);
    const byType = (t: string) => res.entities.filter((e) => e.type === t);

    expect(byType('custom_emoji').map(at)).toEqual(['🐼', '🐼']);
    expect(byType('underline').map(at)).toEqual([WHEEL]);
    expect(at(byType('bold')[0])).toBe(
      res.text.slice(0, res.text.lastIndexOf('🐼')),
    );
    expect(
      byType('text_link').map((e) => [at(e), (e as { url: string }).url]),
    ).toEqual([
      [WHEEL, WHEEL],
      [GROUP, GROUP],
    ]);
  });

  it('старую ссылку на плейсхолдере заменяет нашей', () => {
    const res = applyTemplateLinks('ССЫЛКА НА КОЛЕСО', [
      { type: 'text_link', offset: 0, length: 16, url: 'https://old' },
    ]);
    expect(res.entities).toEqual([
      { type: 'text_link', offset: 0, length: WHEEL.length, url: WHEEL },
    ]);
  });

  it('«ВАША ССЫЛКА» → ссылка на колесо, ссылка автора выкидывается', () => {
    // как в реальном шаблоне: подчёркнутая ссылка на чужой адрес
    const res = applyTemplateLinks('🐼 ВАША ССЫЛКА\n\nдалее', [
      { type: 'underline', offset: 3, length: 11 },
      { type: 'text_link', offset: 3, length: 11, url: 'https://author' },
      { type: 'bold', offset: 16, length: 5 },
    ]);
    const shift = WHEEL.length - 11;
    expect(res.text).toBe(`🐼 ${WHEEL}\n\nдалее`);
    expect(res.entities).toEqual([
      { type: 'underline', offset: 3, length: WHEEL.length },
      { type: 'text_link', offset: 3, length: WHEEL.length, url: WHEEL },
      { type: 'bold', offset: 16 + shift, length: 5 },
    ]);
  });

  it('без плейсхолдеров ничего не меняет', () => {
    const ents = [{ type: 'bold' as const, offset: 0, length: 3 }];
    expect(applyTemplateLinks('abc', ents)).toEqual({
      text: 'abc',
      entities: ents,
    });
  });
});

describe('entitiesToHtml', () => {
  it('вложенное оформление, ссылка, эмодзи, экранирование', () => {
    // 🐼 — 2 UTF-16 юнита
    const text = '🐼 Жми <тут> & a"b';
    expect(
      entitiesToHtml(text, [
        { type: 'custom_emoji', offset: 0, length: 2, custom_emoji_id: '5' },
        { type: 'bold', offset: 3, length: 9 },
        { type: 'text_link', offset: 7, length: 5, url: 'https://x?a=1&b="2"' },
        { type: 'mention', offset: 15, length: 1 }, // не оформление — без тега
      ]),
    ).toBe(
      '<tg-emoji emoji-id="5">🐼</tg-emoji> <b>Жми <a href="https://x?a=1&amp;b=&quot;2&quot;">&lt;тут&gt;</a></b> &amp; a"b',
    );
  });

  it('entity до конца текста и pre с языком', () => {
    expect(
      entitiesToHtml('x<1', [
        { type: 'pre', offset: 0, length: 3, language: 'js' },
      ]),
    ).toBe('<pre><code class="language-js">x&lt;1</code></pre>');
  });

  it('stripCustomEmoji оставляет запасной символ', () => {
    expect(
      stripCustomEmoji('<tg-emoji emoji-id="5">🐼</tg-emoji> <b>a</b>'),
    ).toBe('🐼 <b>a</b>');
  });
});

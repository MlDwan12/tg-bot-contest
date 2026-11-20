import { extForMime } from './upload-ext.helper';

describe('extForMime — расширение по типу, а не по имени от клиента', () => {
  it('разрешённые типы', () => {
    expect(extForMime('image/png')).toBe('.png');
    expect(extForMime('image/jpeg')).toBe('.jpg');
    expect(extForMime('video/quicktime')).toBe('.mov');
  });

  it('незнакомый тип — без расширения (не .html и т.п.)', () => {
    expect(extForMime('text/html')).toBe('');
  });
});

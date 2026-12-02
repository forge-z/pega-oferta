import { describe, expect, test } from 'vitest';
import { normalizarProdutoMl, produtoDoHtmlDaVitrineML, converterLinkAfiliado } from '../src/lib/afiliado.ts';

const vitrine = '<script>{"id":"card-featured","type":"recommendations","track":{"c_id":"\\u002Fhome\\u002Fcard-featured"},"url":"www.mercadolivre.com.br\\u002Fgeladeira-347l\\u002Fup\\u002FMLBU5806082525?pdp_filters=item_id%3AMLB5533528043"}</script>' +
  '<script>{"id":"other","url":"https:\\u002F\\u002Fwww.mercadolivre.com.br\\u002Fgeladeira-480l\\u002Fp\\u002FMLB63350887"}</script>';

describe('vitrine do ML', () => {
  test('usa o card de destaque /up e nunca a recomendacao /p', () => {
    expect(produtoDoHtmlDaVitrineML(vitrine)).toBe('https://www.mercadolivre.com.br/geladeira-347l/up/MLBU5806082525?pdp_filters=item_id:MLB5533528043');
    expect(produtoDoHtmlDaVitrineML('<script>{"id":"other","url":"https:\\u002F\\u002Fwww.mercadolivre.com.br\\u002Fgeladeira-480l\\u002Fp\\u002FMLB63350887"}</script>')).toBeNull();
  });
  test('anuncio exato exige pdp_filters; vitrine nao e produto', () => {
    expect(normalizarProdutoMl('https://www.mercadolivre.com.br/g/up/MLBU5806082525?pdp_filters=item_id%3AMLB5533528043&utm_source=x')).toBe('https://www.mercadolivre.com.br/g/up/MLBU5806082525?pdp_filters=item_id:MLB5533528043');
    expect(normalizarProdutoMl('https://www.mercadolivre.com.br/g/up/MLBU5806082525')).toBeNull();
    expect(normalizarProdutoMl('https://www.mercadolivre.com.br/social/pp1')).toBeNull();
    expect(normalizarProdutoMl('https://www.mercadolivre.com.br/g/p/MLB63350887')).toBe('https://www.mercadolivre.com.br/g/p/MLB63350887');
  });
  test('conversao mantem o anuncio e aplica a etiqueta', () => {
    const marca = { mercadolivre_tag: 'festaz:50958232', amazon_tag: '', shopee_id: '', aliexpress_id: '', awin_id: '' };
    const r = converterLinkAfiliado('https://www.mercadolivre.com.br/g/up/MLBU5806082525?pdp_filters=item_id%3AMLB5533528043&matt_tool=70540603', marca);
    const p = new URL(r.urlAfiliado);
    expect(p.searchParams.get('pdp_filters')).toBe('item_id:MLB5533528043');
    expect(p.searchParams.get('matt_word')).toBe('festaz');
    expect(p.searchParams.get('matt_tool')).toBe('50958232');
  });
});

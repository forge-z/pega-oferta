# Extensao do Chrome — pega-oferta

Abre a pagina do produto no seu navegador (onde a loja entrega preco de verdade),
le nome, preco e foto, e manda para o painel ja com a sua tag de afiliado.

## Instalar

1. Abra `chrome://extensions` e ligue o **Modo do desenvolvedor**
2. Clique em **Carregar sem compactacao** e escolha esta pasta (`extensao-chrome`)
3. Abra o popup, cole o **token de API** (painel -> Conexoes -> Gerar token) e salve

Servidor padrao: `https://ofertas.forgez.me`. Se o seu for outro, troque no campo.

## Usar

- **Pagina aberta:** abra o produto na loja e clique no icone da extensao — ela le a aba atual.
- **Link colado:** cole o endereco em *Link do produto* e clique em **Abrir e extrair**.
  Ela abre a pagina numa aba de fundo, le os dados e fecha a aba sozinha.
- Depois escolha **Salvar no catalogo** (entra na esteira para voce aprovar) ou
  **Salvar e Disparar** (manda na hora).

## Por que extensao e nao servidor

Mercado Livre e Amazon nao entregam preco para requisicao de servidor: exigem
navegador com JavaScript. Na extensao a leitura acontece com a sua sessao e o
seu IP, entao o valor que aparece na tela e o valor que vai para a oferta.

# Entrega: melhorias de busca — 09/12/2026

Implementação na branch `main`, em oito commits por tarefa, seguidos de um commit de correções e validação. Não houve deploy, alteração de `.env`, chaves ou segredos.

## Arquivos alterados

| Arquivo | Alteração |
| --- | --- |
| `data/stores.json` | Diretório com as 48 lojas/fontes do anexo, incluindo as 14 anteriores; localização, jogos, templates, logos, categoria e estado. URLs ausentes continuam ausentes. |
| `data/store-health.json` | Resultado real da checagem HTTP; permite desativar links 404/410 por jogo. |
| `data/yugioh-images.json` | Manifesto das imagens hospedadas localmente. |
| `assets/images/yugioh/46986414.jpg` | Imagem local de catálogo de Dark Magician. |
| `assets/images/yugioh/89631139.jpg` | Imagem local de catálogo de Blue-Eyes White Dragon. |
| `js/common.js` | Carregamento assíncrono das lojas, categorias visuais e filtros por nome/província/cidade/jogo; seleções persistentes; navegação dos quatro jogos; autocomplete normalizado. |
| `js/card-data.js` | Normalização de consultas; nomes com duas faces; marca de fuzzy; filtros e ordenação remotos no Scryfall. |
| `js/card-search.js` | Resolução exata/fuzzy, sugestão visível, reinício seguro da paginação ao filtrar, total desconhecido e carregamento completo com cancelamento. |
| `js/card.js` | Aviso de referência, fallback textual para logos, preços reais separados e ordenação comparável em CAD. |
| `js/pokemon-provider.js` | Cache de sets Pocket por uma hora na sessão; dois workers de collection com ordem preservada; consultas normalizadas. |
| `js/prices.js` | Avisos com fonte/data do câmbio; referência EUR quando USD normal está ausente; isolamento entre impressões/acabamentos. |
| `js/card-detail.js` | Avisos de preço, ofertas opcionais, atualização após carregar lojas e adaptação de raridade/texto/legalidades aos novos jogos. |
| `js/store-prices.js` | Cliente opcional com cache, até duas requisições simultâneas, observação de visibilidade e fallback em hospedagem estática. |
| `js/provider-client.js` | Transporte dos novos providers: fila serial, cache limitado a 4 MiB/100 entradas, deduplicação, timeout, cancelamento e cooldown de 429. |
| `js/yugioh-provider.js` | Oito métodos do contrato CardData; impressão identificada por carta/código/raridade; sem hotlink de imagens ou empréstimo de preço agregado. |
| `js/onepiece-provider.js` | Oito métodos do contrato; sets, starters, promos e DON!!; identidade independente para cada arte; paginação dos dados realmente retornados. |
| `js/locales.js` | Novos textos nos cinco idiomas, incluindo preços, lojas e carregamento parcial. |
| `js/script.js` | Vitrine dos novos jogos e atualização das lojas após o JSON carregar. |
| `js/library-data.js` | Validação das bibliotecas aceita os novos jogos. |
| `js/my-decks.js` | Identificação e nomes dos novos jogos nas listas. |
| `js/wishlist.js` | Links de retorno ao catálogo preservam o jogo selecionado. |
| `index.html` | Carregamento dos novos módulos de providers e ofertas. |
| `card.html` | Carregamento dos novos módulos de providers e ofertas. |
| `card-detail.html` | Carregamento dos novos módulos de providers e ofertas. |
| `competitive.html` | Registro dos providers adicionais sem inventar suporte a torneios desses jogos. |
| `my-decks.html` | Módulos e opções dos novos jogos. |
| `wishlist.html` | Módulos e opções dos novos jogos. |
| `css/styles.css` | Disposição dos filtros de lojas. |
| `css/card.css` | Legibilidade dos avisos e ofertas. |
| `css/expansion.css` | Quebra de linha no seletor de quatro jogos e nos nomes de lojas. |
| `server.js` | Rota opcional `/api/store-price`, validação de parâmetros e disponibilização estática de `data/`. |
| `server/store-prices.js` | Agregador de APIs públicas Shopify com cache de dez minutos, limite de fila, cooldown, timeout e associação conservadora de impressão. |
| `scripts/live-check.js` | Modo `--stores`. |
| `scripts/check-store-links.js` | Checagem de status sem ler HTML, relatório por jogo e escrita atômica. |
| `scripts/cache-yugioh-images.js` | Download explícito, limitado e espaçado de imagens para hospedagem própria. |
| `package.json` | Comando `npm run check:stores`. |
| `tests/card-data.test.js` | Normalização, fuzzy, filtros e ordenação remotos. |
| `tests/pokemon.test.js` | Cache compartilhado de Pocket e ordem da collection. |
| `tests/prices.test.js` | Ausência de preço normal e rejeição de preço de outra impressão. |
| `tests/pages.test.js` | Diretório expandido, persistência de lojas, novos jogos, detalhes e carregamento completo. |
| `tests/expanded-providers.test.js` | Identidade de raridade/arte, métodos dos providers, paginação e rate limit. |
| `tests/store-prices.test.js` | CAD confirmado, associação de impressão, disponibilidade, cache, 429 e máximo de duas requisições no frontend. |
| `tests/store-links.test.js` | Diferenciação de 200, 429 e 404 sem parsing de HTML. |
| `docs/Architecture.md` | Fluxos, caches e contratos atualizados. |
| `docs/DataSources.md` | Fontes oficiais, verificação realizada e limites de cobertura/preços/imagens. |
| `docs/Busca-Validacao.md` | Este relatório e o roteiro de revisão manual. |

## Como testar manualmente

Execute `npm start` e abra `http://127.0.0.1:5500`. Para ver a interface em português, escolha PT no seletor de idioma.

| Tarefa | Procedimento e resultado esperado |
| --- | --- |
| 1 — Lojas | Abra `card.html?game=mtg&name=Lightning%20Bolt`. Na sidebar, filtre QC/Montreal e procure Silver Goblin. Remova sua seleção, limpe a busca de loja e confirme que as outras seleções permanecem. TCGplayer/Cardhoarder/MTGTop8 ficam nas referências. Lojas sem template e links 404 ficam indisponíveis. |
| 2 — Nomes | Pesquise `  Éowyn, Shieldmaiden  ` e depois `Lighning Bolt`. O nome retornado mantém a grafia original; quando o Scryfall resolver pelo fuzzy aparece “Você quis dizer”. Teste `Delver of Secrets // Insectile Aberration`. Digite rapidamente no autocomplete e confira a última consulta e no máximo oito opções. |
| 3 — Filtros | Em `card.html?game=mtg`, combine raridade rara, cor vermelha, tipo Instant e menor preço. No Network, confira `r:rare`, `c:r`, `t:instant` e `dir=asc`. Em `card.html?game=pokemon&name=Pikachu`, confira o total desconhecido enquanto houver páginas. Use “Carregar tudo”, pare e confirme que a paginação pode continuar. |
| 4 — Pokémon | Pesquise Pikachu e navegue entre páginas; o diretório Pocket não deve ser baixado a cada busca durante uma hora. Importe um TXT com `4 Tangela TWM 1` e `4 Pikachu`; confira associação e ordem das entradas. O transporte continua serial e espaçado; collection usa até dois workers. |
| 5 — Referências | Abra uma carta e outra impressão. Confira fonte/data do câmbio, aviso de referência e variantes separadas por impressão. Se a impressão só tiver foil, o preço normal permanece indisponível. Silver Goblin e Face to Face continuam acessíveis como buscas quando não há cotação confirmada. |
| 6 — Agregador | Abra `/api/store-price?game=mtg&name=Lightning%20Bolt&set=Magic%202010&number=146`. Quando as APIs autorizarem a resposta e a impressão corresponder, aparecem CAD, variante, disponibilidade e data. Com 429, moeda desconhecida ou falta de correspondência, `offers` pode ser vazio. Na página, role até novas cartas e confira até duas chamadas simultâneas. Sirva o site estaticamente sem backend para conferir o fallback. |
| 7 — Links | Execute `npm run check:stores`; examine `data/store-health.json` e recarregue. 404/410 desativam somente os links afetados; 403/429/timeout não são classificados como links quebrados. Agende o comando no scheduler externo de sua escolha e inclua o relatório na próxima publicação. |
| 8 — Jogos | Abra `card.html?game=yugioh`, escolha uma coleção e pesquise Dark Magician. As raridades da mesma edição têm IDs distintos e imagens sem associação ficam indisponíveis. Abra `card.html?game=onepiece&set=OP-01`, selecione Roronoa Zoro e compare a arte normal e Parallel. Confira starters, promos e DON!! no diretório. Não aparecem formatos de Magic nem navegação competitiva sem provider. |

Para ampliar as imagens locais de Yu-Gi-Oh, execute `node scripts/cache-yugioh-images.js <art-id> [art-id ...]` e inclua os arquivos e o manifesto na futura publicação. O comando não faz deploy.

## Verificação realizada

- `npm run check`: aprovado; 51 arquivos JavaScript verificados e assets HTML existentes.
- `npm test`: aprovado; 118 testes, zero falhas.
- Checagem HTTP real: 68 templates consultados; 56 respostas 200, sete 403 e cinco 404. Chez Geeks: MTG/Pokémon 404; Carta Magica: MTG/Pokémon/Yu-Gi-Oh 404. Dados registrados no JSON, sem interpretar HTML.
- APIs reais: `cart.js` informou CAD para Face to Face, Silver Goblin e 401 Games; a amostra de produtos retornou 429 em Face to Face/Silver Goblin e nenhuma oferta verificável nas três lojas. Nenhum preço foi criado para preencher essa ausência.
- APIs reais dos novos jogos: busca de Dark Magician, busca de Luffy, listagem de sets/starters e detalhe de DON!! validados contra os schemas atuais. As imagens de catálogo de Dark Magician e Blue-Eyes foram baixadas para hospedagem própria.
- Os testes automatizados de páginas usam JSDOM e respostas controladas; a tabela acima é um roteiro para revisão humana, não uma afirmação de inspeção visual em navegador.

## Limitações e próximo passo

A comparação não cobre todas as lojas e não garante o menor preço em todo o Canadá. A integração pública está limitada a três lojas Shopify; não há conector CrystalCommerce sem API pública documentada. Nome, edição, número e tipo precisam corresponder; dados ambíguos produzem nenhuma oferta. Disponibilidade é online, sem confirmação por filial; frete, impostos e diferenças de condição/acabamento precisam ser comparados antes da compra.

As localizações e o suporte a jogos do diretório vêm do anexo. Templates ausentes não foram adivinhados. A checagem HTTP valida resposta de rota, não a precisão dos resultados de busca. O scheduler periódico e o deploy não foram configurados.

Yu-Gi-Oh e One Piece preservam valores brutos por impressão/arte, mas moeda e acabamento não declarados nas amostras impedem sua conversão segura para CAD. Yu-Gi-Oh exige hospedagem própria e não fornece associação verificável de todas as artes a impressões; há apenas duas imagens locais de catálogo inicialmente. O OPTCG retorna algumas famílias sem paginação remota, exigindo download e paginação local do resultado.

Próximo passo sugerido: obter das lojas acesso/documentação para confirmar impressão, condição, acabamento e moeda sem bloqueio de API; depois ampliar os conectores e a cobertura de imagens. A estrutura permite acrescentá-los sem alterar o catálogo estático.

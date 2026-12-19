# Arquitetura

Atualizado em 26/11/2026. Este documento descreve o código implementado neste repositório.

## Diagnóstico e stack

O projeto original é uma aplicação multipágina em HTML5, CSS e JavaScript clássico, sem React, bundler, banco de dados ou backend. Sidebar, pesquisa, lojas, importação TXT, paginação e galeria foram preservadas. Na revisão visual posterior solicitada pelo usuário, a interface passou a usar azul profundo, dourado e tipografia Segoe UI/Bahnschrift. Não foram fornecidas capturas junto ao pedido inicial; a revisão posterior utilizou a prévia real integrada do VS Code.

O catálogo continua executável em hospedagem estática; contas exigem o servidor Node. `server.js` acrescenta um servidor Node, sem dependências de produção, para servir os mesmos arquivos e consultar TopDeck com credenciais privadas. O único pacote instalado, `jsdom`, é uma dependência de desenvolvimento para testes de integração do DOM. Contas usam Supabase Auth gerenciado; as listas usam uma tabela JSONB com políticas RLS e uma migração SQL. Consulte [Autenticação](Autenticacao.md).

## Estrutura e responsabilidades

| Arquivo | Responsabilidade |
| --- | --- |
| `index.html`, `js/script.js` | Entrada, pesquisa, coleções obtidas automaticamente e links de lojas existentes |
| `card.html`, `js/card.js` | Grid/lista, ações, paginação local e filtros das cartas já recuperadas |
| `js/card-search.js` | Primeira carga automática, paginação remota, lotes de importação, skeleton, erros e repetição |
| `card-detail.html`, `js/card-detail.js` | Carta selecionada, regras, legalidade e preços da impressão identificada |
| `js/card-arts.js` | Edições, comparação de preços e galeria paginada; links selecionam outra impressão |
| `js/card-data.js` | Contrato comum, registro de provedores, adaptador Scryfall, cache e transporte Magic |
| `js/pokemon-provider.js` | Transporte TCGdex, exclusão de Pocket, normalização, variantes e correspondência de coleções |
| `js/prices.js` | Registros de preço, identificação de acabamento/moeda/fonte e formatação sem câmbio fixo |
| `js/common.js` | Sidebar, pesquisa compartilhada, estado de autenticação, idioma, jogo e navegação |
| `js/lands.js` | Manifesto dos 14 ciclos, consultas exatas e filtros específicos de terrenos |
| `competitive.html`, `js/competitive.js` | Torneios, classificações, decklists, importação colada, comparação e análise |
| `js/tournament-data.js` | Adaptadores Limitless/TopDeck e normalização pública de resultados/decklists |
| `js/meta-analysis.js` | Funções puras para frequência, médias, categorias, distribuição e comparação |
| `js/deck-import.js` | Parser limitado, quantidades, seções, identificadores e compatibilidade de imports antigos |
| `js/storage.js` | Preferências e cache de sessão com tolerância a bloqueio de armazenamento |
| `js/i18n.js`, `js/locales.js` | Módulo de localização existente ampliado para cinco idiomas e fallback inglês |
| `css/expansion.css` | Ajustes compactos, novos controles, responsividade e impressão de decklists |
| `server.js` | Arquivos públicos e proxy restrito da TopDeck; nunca serve `.env` |
| `tests/`, `scripts/` | Testes nativos Node, integração jsdom, verificação de sintaxe e smoke de APIs reais |

## Contrato e fluxo

`CardData.provider()` retorna exclusivamente o jogo ativo, Magic por padrão. Cada adaptador implementa `search`, `get`, `named`, `sets`, `autocomplete`, `collection`, `arts` e `localized`. `selectGame` só aceita provedores registrados. O seletor desabilita jogos sem adaptador; Pokémon está habilitado após validação real do TCGdex. URLs incluem `game`, evitando abrir uma impressão no jogo errado. A escolha de jogo fica na URL; a preferência de idioma fica em armazenamento local.

O modelo comum contém `id`, `game`, `source`, `name`, `collection`, `number`, `images`, `prices`, `fetchedAt`, `priceUpdatedAt`, `serialization` e `metadata`. Identificadores externos são sempre contextualizados por jogo/fonte. `toView` mantém compatibilidade com os componentes originais sem misturar regras Pokémon e Magic.

Fluxo de catálogo: parâmetros da URL → provedor → cache/fila → API → normalização → filtros → página visível. Nenhuma base completa é baixada na inicialização. Scryfall retorna sua primeira página; TCGdex solicita 30 registros. Somente as cartas Pokémon visíveis recebem enriquecimento de detalhes/preços, com dois consumidores e transporte serializado. Mudanças de página abortam os consumidores obsoletos.

Fluxo competitivo: Limitless pública diretamente no navegador; TopDeck somente por `/api/topdeck/*` no servidor. Resultados são carregados por campeonato ou pela ação explícita de carregar a página. Decklists externas permanecem links: o aplicativo não busca silenciosamente uma lista possivelmente editada após o evento.

## Persistência e segurança

Contas reais são verificadas pelo Supabase Auth via `server/auth.js`; a sessão usa cookies HttpOnly e o servidor não armazena senhas. `js/storage.js` obtém a identidade de `/api/auth/session`. O servidor não usa banco local e só guarda cache/contadores temporários em memória. Decks e wishlist ficam no PostgreSQL do mesmo projeto Supabase, com RLS e controle de revisão. A migração e os limites estão em [Listas da conta](ListasDaConta.md). Rascunhos de gravações pendentes ficam no navegador por usuário. A antiga senha compartilhada não libera acesso. Configuração e limites: [Autenticação](Autenticacao.md). Preferências de idioma, lojas e layout ficam no navegador; imports e cache de catálogo ficam na sessão. Torneios não são persistidos em disco.

Chaves TopDeck são lidas de variável de ambiente, enviadas exclusivamente ao domínio fixo da fonte e nunca devolvidas ao frontend. O proxy admite somente listagem e classificação públicas, sem `view=staff`, rodadas, cadastro ou operações de escrita. Campos não necessários, como Discord e contato, são descartados na resposta ao cliente.

## Limites arquiteturais atuais

O sistema de localização customizado existente foi mantido, sem adicionar uma biblioteca de runtime. A interface tem traduções para en/pt/es/fr/de; nomes e textos oficiais das cartas continuam em inglês. Não há integração Scrydex, ingestão histórica persistente, equivalência funcional global de reimpressões Pokémon ou armazenamento central de torneios. A validação TopDeck com credencial real permanece pendente. A revisão visual posterior foi feita na prévia integrada do VS Code, conforme `Changes.md`.

## Store directory (2026-12-09)

`data/stores.json` is the source for stores, game-specific search templates and geography. `common.js` loads it asynchronously; catalog loading never depends on this request. Physical and online Canadian stores are grouped separately from reference sources. Missing search templates stay unavailable. Sidebar filters preserve selections even when rows are hidden. Optional `data/store-health.json` disables only game links with confirmed 404/410 statuses. Static hosts must serve the `data` directory.

## Search and optional offers (2026-12-09)

- `CardData.normalizeQuery/nameQuery` trim names, remove diacritics for requests, and handle double-face separators; returned display names remain intact. Plain Magic names resolve exact then fuzzy before the paginated search. Fuzzy matches carry `metadata.fuzzyMatch` and a visible suggestion. Advanced Scryfall syntax remains supported. Autocomplete retains its 300 ms debounce, eight-result cap and subscriber cancellation.
- Magic rarity/color/type and order are sent to Scryfall; changing these restarts remote pagination. Catalogs load pages on demand without the partial-loading counter or a bulk-load button. Hover/focus on the next-page arrow prefetches at most one remote page and navigation consumes the same result; imports continue to resolve batches as needed. Appending data keeps visible card DOM nodes when the visible slice is unchanged. Pokémon totals remain unknown until the last page. Pocket set IDs have a separate session cache with a one-hour TTL; collection uses two ordered workers over the existing serial, paced transport.
- `server/store-prices.js` queries a fixed directory allowlist of public Shopify Ajax APIs, with at most three concurrent JSON requests per origin, starts paced 150 ms apart, timeouts, per-origin 429 cooldown, shared downloads (including currency discovery) and a bounded ten-minute result cache. It never accepts client-supplied upstream URLs. Only products matching name/set/collector number and single-card type can produce quotes; currency must be confirmed CAD from `cart.js`, and each variant must have integer-cent price and boolean availability. All returned variant labels remain visible. No CrystalCommerce connector is enabled without a documented public API.
- `js/store-prices.js` loads the current page with at most six frontend requests concurrently, including cards below the fold. `/api/store-price?stream=1` sends NDJSON snapshots as product pages and verified variant quotes arrive; ordinary JSON remains supported. Each card paints immediately, with sorting deferred until the page batch settles. Page changes ignore stale updates and skip queued lookups for cards no longer on the page; rerenders reuse pending lookups. A bounded session cache reuses successful quotes for ten minutes across navigation; failed/incomplete results expire after one minute. Quotes remain separate from reference prices. `partial: true` explicitly excludes any claim of the cheapest price across Canada; `complete` indicates whether this lookup has finished.
- `js/provider-client.js` supplies bounded caching, deduplication, cancellation, serial pacing, timeouts and Retry-After handling for the new providers. `yugioh-provider.js` identifies printings by source card + set code + rarity, and `onepiece-provider.js` by family + printed identifier + artwork identifier. APIs without remote pagination are paginated over actual returned rows. Catalog directories prevent automatic downloads of the full One Piece catalog.
- New providers implement all eight CardData methods and register before `common.js`. Their catalog, details, import and account library validation are enabled; competitive navigation stays limited to MTG/Pokémon. Missing legalities are not presented as Magic legality rules for the new games.
- Yu-Gi-Oh images prefer the local manifest and fall back to `/api/yugioh/images/:id.jpg` for the same artwork if a bundled file is missing. `server/yugioh-images.js` downloads from a fixed source, deduplicates concurrent requests and persists validated JPEGs in `.cache/yugioh-images/`. Up to three downloads overlap, with starts paced 250 ms apart and a failure cooldown. Printing views use representative default card artwork, not a verified edition-specific scan. The existing explicit image mirror command remains available for static hosting.

Catalog cards keep the compact price and actions only. Detailed reference disclaimers and retailer quotes are displayed on the card detail page; the catalog does not request store quotes. Pokemon reference-price enrichment remains enabled.

Store card buttons use confirmed product URLs from price discovery, including sold-out listings, without another retailer request. Discovery also warms the `/api/store-link` cache. Both lookups explicitly include unavailable Shopify products. Product resolution is independent of prices/currency/stock; rows display verified prices and stock status when available. If a product page cannot be confirmed, `/api/store-link` returns the user to the local card details with a notice and other stores, preserving the printing ID. Reference sources retain their existing links. This route requires the Node server. Retailer errors trigger a short cooldown in addition to the longer 429 cooldown, so failures do not repeatedly occupy the request pool.

Card-source transports retry a transient network/5xx failure once after a short delay, preserving request deduplication and rate-limit cooldown. Timeouts and 4xx responses do not cause automatic retries. One Piece searches retain successful categories when another category fails, mark the result partial and leave its total unknown; complete failures remain visible and retryable.

Pokemon search records resolve collection names through the shared cached set directory before retailer lookups. Detail enrichment restores artwork omitted by search records; failed high-resolution scans can fall back to the same card's low-resolution scan. Store-price queries carry the Pokemon set code so Face to Face titles containing an exact code such as `sv06-001` can establish printing identity without a collection name. Silver Goblin uses full condition names such as `Near Mint`. Retailer matching checks the complete card name at edition boundaries, preserving internal dashes and parentheses in Yu-Gi-Oh names. Frontend price requests snapshot printing identity before queueing and discard results if detail enrichment changed that identity.

Pokemon browser requests prefer `/api/pokemon/...`, a same-origin proxy to the fixed English TCGdex API. It validates paths and query fields, deduplicates downloads, limits concurrency to two, caches cards for five minutes and directories for one hour, retries one transient failure and respects 429 cooldown. Static hosts/older servers fall back to direct API requests, also with one transient retry. Pokemon set codes containing dots (e.g. `sv04.5`) are accepted by retailer-price validation. The homepage selects illustrated editions from exact-name search results, preferring recent sets, and keeps successful cards when one search fails. Home store prices update together after the batch resolves.

Headline prices beside cards (catalog, home and details) prefer the lowest confirmed CAD offer in stock from selected retailers. MTG products with an exact name and vendor set but no collector number can provide `matchLevel: edition` prices, labeled as edition prices and excluded from the exact-printing minimum. Sold-out quotes remain visible with a stock warning. If no retailer quote exists, a clearly labeled market reference is displayed immediately, identifying non-normal variants such as foil. If CAD conversion is unavailable, references retain their original currency. A missing-price message is used only when none of these sources supplies a valid amount. Catalog price sorting still uses the exact in-stock store minimum. Requests retain six frontend lanes, three requests per store, pacing, currency caching and short-lived empty-result caching. The session cache version is bumped when quote interpretation changes.

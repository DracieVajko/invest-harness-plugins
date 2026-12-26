/*
 * What the settings page offers, in plain language.
 *
 * Only settings the engine really reads belong here; a Rust test checks that
 * every `path` exists in the engine configuration.
 * Texts are [English, Slovak].
 */
window.SETTINGS = (() => {
  'use strict';

  const CURRENCIES = ['EUR', 'USD', 'GBP', 'CZK', 'PLN', 'HUF', 'CHF', 'SEK', 'NOK', 'DKK', 'RON', 'CAD', 'AUD', 'JPY'];
  const pct = { type: 'number', unit: ['%', '%'], step: 0.5 };

  return [
    {
      id: 'basics',
      title: ['Basics', 'Základ'],
      fields: [
        { path: 'portfolio.base_currency', type: 'select', options: CURRENCIES.map((c) => [c, c, c]), label: ['Portfolio currency', 'Mena portfólia'], help: ['Everything is converted to this currency. Choose the one your broker account uses.', 'Všetko sa prepočíta na túto menu. Vyberte menu svojho účtu u brokera.'] },
        { path: 'trading.paper_trading', type: 'switch', label: ['Safe mode (paper trading)', 'Bezpečný režim (bez obchodov)'], help: ['On: the engine refuses every order. Invest only proposes; no button on this page sends orders.', 'Zapnuté: jadro odmietne každý pokyn. Invest iba navrhuje, žiadne tlačidlo tu neposiela pokyny.'] },
      ],
    },
    {
      id: 'brokers',
      title: ['Broker accounts', 'Účty u brokera'],
      lead: ['Invest reads positions and cash from Trading 212. Create an API key in the Trading 212 app under Settings → API and allow only reading (account data, portfolio).', 'Invest číta pozície a hotovosť z Trading 212. Kľúč vytvoríte v aplikácii Trading 212 v časti Nastavenia → API. Povoľte iba čítanie (údaje o účte, portfólio).'],
      custom: 'brokers',
      fields: [],
    },
    {
      id: 'limits',
      title: ['Limits and risk', 'Limity a riziko'],
      lead: ['Used for proposals and warnings.', 'Podľa nich vznikajú návrhy a upozornenia.'],
      fields: [
        { path: 'risk.max_position_pct', ...pct, min: 0.1, max: 100, label: ['Largest single position', 'Najväčšia jedna pozícia'], help: ['Warn above this share of the portfolio and never propose buying more.', 'Nad týmto podielom portfólia príde upozornenie a ďalší nákup sa nenavrhne.'] },
        { path: 'risk.stop_loss_pct', ...pct, min: 0, max: 100, label: ['Warn when a position loses', 'Upozorniť pri strate pozície'], help: ['0 turns the warning off.', '0 upozornenie vypne.'] },
        { path: 'portfolio.min_cash_reserve_pct', ...pct, min: 0, max: 100, label: ['Cash reserve', 'Rezerva v hotovosti'], help: ['This share of the portfolio stays untouched by buy proposals.', 'Tento podiel portfólia návrhy na nákup nepoužijú.'] },
        { path: 'trading.max_daily_loss_pct', ...pct, min: 0, max: 100, label: ['Stop buying after a daily loss of', 'Nekupovať po dennej strate'], help: ['No buy proposals for the rest of the day. 0 turns it off.', 'Do konca dňa už nepríde návrh na nákup. 0 pravidlo vypne.'] },
        { path: 'portfolio.max_positions', type: 'number', min: 1, max: 10000, step: 1, advanced: true, label: ['Most positions', 'Najviac pozícií'] },
        { path: 'risk.max_daily_trades', type: 'number', min: 0, max: 1000, step: 1, advanced: true, label: ['Most proposals per analysis', 'Najviac návrhov na analýzu'], help: ['Also the daily limit for orders.', 'Zároveň denný limit pokynov.'] },
        { path: 'trading.min_order_value', type: 'number', min: 0, step: 1, unit: 'currency', advanced: true, label: ['Smallest trade worth proposing', 'Najmenší obchod v návrhoch'] },
        { path: 'trading.enable_fractional', type: 'switch', advanced: true, label: ['Fractional shares', 'Zlomkové akcie'], help: ['Off: proposals use whole shares only.', 'Vypnuté: návrhy počítajú iba s celými akciami.'] },
      ],
    },
    {
      id: 'signals',
      title: ['Buy and sell signals', 'Signály na nákup a predaj'],
      lead: ['Calculated from daily prices of the stocks you hold.', 'Počítajú sa z denných cien akcií, ktoré držíte.'],
      fields: [
        { path: 'signals.enable_technical', type: 'switch', label: ['Calculate signals', 'Počítať signály'], help: ['Uses the RSI indicator and moving averages.', 'Používa ukazovateľ RSI a kĺzavé priemery.'] },
        { path: 'signals.min_signal_strength', type: 'number', min: 0, max: 1, step: 0.05, label: ['Weakest signal to use', 'Najslabší použitý signál'], help: ['0 uses all of them, 1 only the strongest.', '0 použije všetky, 1 iba najsilnejšie.'] },
        { path: 'signals.lookback_days', type: 'number', min: 30, max: 3650, step: 1, unit: ['days', 'dní'], advanced: true, label: ['Price history', 'História cien'], help: ['Must cover the long average.', 'Musí pokryť dlhý priemer.'] },
        { path: 'signals.ma_short', type: 'number', min: 2, max: 1000, step: 1, unit: ['days', 'dní'], advanced: true, label: ['Short average', 'Krátky priemer'] },
        { path: 'signals.ma_long', type: 'number', min: 3, max: 2000, step: 1, unit: ['days', 'dní'], advanced: true, label: ['Long average', 'Dlhý priemer'] },
        { path: 'signals.rsi_period', type: 'number', min: 2, max: 200, step: 1, unit: ['days', 'dní'], advanced: true, label: ['RSI period', 'Obdobie RSI'] },
        { path: 'signals.rsi_oversold', type: 'number', min: 0, max: 100, step: 1, advanced: true, label: ['RSI: cheap below', 'RSI: lacné pod'], help: ['Below this value a stock counts as oversold (buy signal).', 'Pod touto hodnotou je akcia prepredaná (signál na nákup).'] },
        { path: 'signals.rsi_overbought', type: 'number', min: 0, max: 100, step: 1, advanced: true, label: ['RSI: expensive above', 'RSI: drahé nad'], help: ['Above this value a stock counts as overbought (sell signal).', 'Nad touto hodnotou je akcia prekúpená (signál na predaj).'] },
      ],
    },
    {
      id: 'alerts',
      title: ['Alerts and news', 'Upozornenia a správy'],
      lead: ['The limits are filled in for every new alert. You can change them there.', 'Limity sa predvyplnia pri každom novom upozornení. Tam ich môžete zmeniť.'],
      fields: [
        { path: 'alerts.default_take_profit', type: 'number', step: 10, unit: 'currency', label: ['Profit to report', 'Zisk na upozornenie'] },
        { path: 'alerts.default_stop_loss', type: 'number', max: 0, step: 10, unit: 'currency', label: ['Loss to report', 'Strata na upozornenie'], help: ['A negative number, for example -100.', 'Záporné číslo, napríklad -100.'] },
        { path: 'risk.trailing_stop_pct', ...pct, min: 0, max: 100, label: ['Drop from the highest profit', 'Pokles z najvyššieho zisku'], help: ['0 leaves it out.', '0 ho vynechá.'] },
        { path: 'news.track_symbols', type: 'list', label: ['Also follow', 'Sledovať aj'], help: ['Symbols you do not own, separated by commas: MSFT, NVDA', 'Symboly, ktoré nevlastníte, oddelené čiarkou: MSFT, NVDA'] },
        { path: 'news.lookahead_hours', type: 'number', min: 1, max: 720, step: 1, unit: ['hours', 'hodín'], advanced: true, label: ['News from the last', 'Správy za posledných'] },
      ],
    },
    {
      id: 'pie',
      title: ['Pie builder', 'Zostavenie koláča'],
      lead: ['Defaults for the “invest pie” command and for AI assistants.', 'Predvolené hodnoty pre príkaz „invest pie“ a pre AI asistentov.'],
      fields: [
        { path: 'pie_builder.default_risk_profile', type: 'select', label: ['Risk', 'Riziko'], options: [['conservative', 'Conservative', 'Opatrné'], ['moderate', 'Moderate', 'Stredné'], ['aggressive', 'Aggressive', 'Odvážne']] },
        { path: 'pie_builder.max_stocks', type: 'number', min: 1, max: 50, step: 1, label: ['Number of stocks', 'Počet akcií'] },
        { path: 'pie_builder.preferred_sectors', type: 'checks', label: ['Sectors', 'Sektory'], help: ['None selected means all.', 'Bez výberu sa použijú všetky.'], options: [['technology', 'Technology', 'Technológie'], ['healthcare', 'Healthcare', 'Zdravotníctvo'], ['financials', 'Financials', 'Financie'], ['consumer', 'Consumer goods', 'Spotrebný tovar'], ['industrials', 'Industry', 'Priemysel'], ['energy', 'Energy', 'Energetika'], ['etf', 'ETFs', 'ETF fondy']] },
        { path: 'pie_builder.excluded_symbols', type: 'list', label: ['Never include', 'Nikdy nezaradiť'], help: ['Symbols separated by commas.', 'Symboly oddelené čiarkou.'] },
      ],
    },
    {
      id: 'files',
      title: ['Files and technical', 'Súbory a technické'],
      fields: [
        { path: 'reporting.formats', type: 'checks', label: ['Save reports as', 'Ukladať reporty ako'], options: [['markdown', 'Readable text (Markdown)', 'Čitateľný text (Markdown)'], ['json', 'Data (JSON)', 'Dáta (JSON)']] },
        { path: 'reporting.output_dir', type: 'text', advanced: true, label: ['Report folder', 'Priečinok na reporty'] },
        { path: 'general.data_dir', type: 'text', advanced: true, label: ['Data folder', 'Priečinok na dáta'], help: ['Existing data is not moved when you change it.', 'Pri zmene sa existujúce dáta nepresunú.'] },
        { path: 'market_data.cache_ttl_seconds', type: 'number', min: 0, max: 86400, step: 30, unit: ['seconds', 'sekúnd'], advanced: true, label: ['Reuse prices for', 'Ceny znovu použiť počas'], help: ['A higher number means fewer requests to Yahoo Finance.', 'Vyššie číslo znamená menej dopytov na Yahoo Finance.'] },
        { path: 'general.log_level', type: 'select', advanced: true, label: ['Detail of the log', 'Podrobnosť záznamu'], help: ['Applies after the next start.', 'Platí od ďalšieho spustenia.'], options: [['ERROR', 'Errors only', 'Iba chyby'], ['WARN', 'Warnings', 'Varovania'], ['INFO', 'Normal', 'Normálna'], ['DEBUG', 'Everything', 'Všetko']] },
      ],
    },
  ];
})();

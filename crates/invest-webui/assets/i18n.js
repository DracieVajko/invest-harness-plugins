/*
 * Language, theme and accent. Loaded in <head>, so the page never flashes in
 * the wrong colours. Every text is [English, Slovak].
 */
window.UI = (() => {
  'use strict';

  const TEXT = {
    'app.title': ['Invest – portfolio', 'Invest – portfólio'],
    'app.sub': ['Your portfolio, on your computer', 'Vaše portfólio vo vašom počítači'],
    'app.skip': ['Skip to content', 'Preskočiť na obsah'],
    'app.sections': ['Sections', 'Sekcie'],
    'mode.paper': ['Safe mode', 'Bezpečný režim'],
    'mode.paper.help': ['Every order is refused', 'Každý pokyn sa odmietne'],
    'mode.live': ['Safe mode is off', 'Bezpečný režim je vypnutý'],

    'tab.overview': ['Overview', 'Prehľad'],
    'tab.portfolio': ['Portfolio', 'Portfólio'],
    'tab.alerts': ['Alerts', 'Upozornenia'],
    'tab.reports': ['Analyses', 'Analýzy'],
    'tab.tax': ['Slovak tax', 'Daň'],
    'tab.schedule': ['Schedule', 'Plán'],
    'tab.settings': ['Settings', 'Nastavenia'],
    'tab.training': ['Data export', 'Export dát'],
    'tab.support': ['Help', 'Pomoc'],

    'look': ['Appearance', 'Vzhľad'],
    'look.lang': ['Language', 'Jazyk'],
    'look.theme': ['Theme', 'Téma'],
    'look.accent': ['Colour', 'Farba'],
    'look.system': ['Same as system', 'Podľa systému'],
    'look.light': ['Light', 'Svetlá'],
    'look.dark': ['Dark', 'Tmavá'],
    'accent.green': ['Green', 'Zelená'],
    'accent.blue': ['Blue', 'Modrá'],
    'accent.violet': ['Violet', 'Fialová'],
    'accent.orange': ['Orange', 'Oranžová'],

    'conn.connecting': ['Connecting…', 'Pripája sa…'],
    'conn.loading': ['Loading…', 'Načítava sa…'],
    'conn.ok': ['Connected', 'Pripojené'],
    'conn.offline': ['No market data', 'Bez trhových dát'],
    'conn.error': ['Not connected', 'Nepripojené'],
    'conn.signin': ['Sign-in needed', 'Treba prihlásenie'],
    'conn.analyzing': ['Analysing…', 'Analyzuje sa…'],

    'act.analyze': ['Run analysis', 'Spustiť analýzu'],
    'act.sync': ['Sync broker', 'Načítať z brokera'],
    'act.refresh': ['Refresh', 'Obnoviť'],
    'act.customize': ['Customize', 'Prispôsobiť'],
    'act.save': ['Save', 'Uložiť'],
    'act.cancel': ['Cancel', 'Zrušiť'],
    'act.remove': ['Remove', 'Odstrániť'],
    'act.up': ['Move {name} up', 'Posunúť {name} vyššie'],
    'act.down': ['Move {name} down', 'Posunúť {name} nižšie'],

    'start.title': ['Three steps to your portfolio', 'Tri kroky k vášmu portfóliu'],
    'start.1': ['Connect Trading 212', 'Pripojte Trading 212'],
    'start.1.text': ['Enter an API key that can only read.', 'Zadajte API kľúč iba na čítanie.'],
    'start.1.go': ['Add account', 'Pridať účet'],
    'start.2': ['Load positions', 'Načítajte pozície'],
    'start.2.text': ['Invest copies positions and cash to this computer.', 'Invest skopíruje pozície a hotovosť do tohto počítača.'],
    'start.3': ['Run the first analysis', 'Spustite prvú analýzu'],
    'start.3.text': ['You get signals, risks and proposals.', 'Dostanete signály, riziká a návrhy.'],

    'w.value': ['Total value', 'Celková hodnota'],
    'w.pnl': ['Profit and loss', 'Zisk a strata'],
    'w.risk': ['Risk', 'Riziko'],
    'w.trend': ['Value over time', 'Vývoj hodnoty'],
    'w.allocation': ['Allocation', 'Rozloženie'],
    'w.market': ['Market today', 'Trh dnes'],
    'w.alerts': ['Alerts', 'Upozornenia'],
    'w.schedule': ['Automatic analysis', 'Automatická analýza'],
    'w.health': ['Data', 'Dáta'],
    'w.runs': ['Recent analyses', 'Posledné analýzy'],

    'today': ['today', 'dnes'],
    'cash': ['Cash', 'Hotovosť'],
    'invested': ['Invested', 'Investované'],
    'positions': ['Positions', 'Pozície'],
    'unrealized': ['Open positions', 'Otvorené pozície'],
    'daychange': ['Change today', 'Zmena dnes'],
    'cashof': ['{cash} in cash', '{cash} v hotovosti'],
    'pnl.sub': ['on open positions', 'na otvorených pozíciách'],
    'other': ['Other', 'Ostatné'],
    'total': ['Total', 'Spolu'],
    'alloc.aria': ['Allocation by position and cash', 'Rozloženie podľa pozícií a hotovosti'],
    'none': ['none', 'žiadne'],

    'risk.none': ['Run an analysis to see the risk.', 'Riziko uvidíte po spustení analýzy.'],
    'risk.low': ['Low', 'Nízke'],
    'risk.mid': ['Medium', 'Stredné'],
    'risk.high': ['High', 'Vysoké'],
    'risk.sub': ['{score} of 100, last analysis', '{score} zo 100, posledná analýza'],

    'health.fresh': ['Up to date', 'Aktuálne'],
    'health.stale': ['Out of date', 'Neaktuálne'],
    'health.offline': ['Offline', 'Offline'],
    'health.sub': ['Yahoo Finance · {time}', 'Yahoo Finance · {time}'],
    'health.accounts': ['Accounts', 'Účty'],
    'health.warn': ['Warnings', 'Varovania'],

    'trend.range': ['Time range', 'Obdobie'],
    'trend.few': ['The chart needs at least two analyses in this period.', 'Graf potrebuje aspoň dve analýzy v tomto období.'],
    'trend.sub': ['min {min} · max {max} · {n} runs', 'min. {min} · max. {max} · analýz: {n}'],
    'trend.since': ['{delta} since {date}', '{delta} od {date}'],
    'trend.aria': ['Portfolio value from {from} to {to}, lowest {min}, highest {max}. Use the left and right arrow keys to read values.', 'Hodnota portfólia od {from} do {to}, najnižšia {min}, najvyššia {max}. Hodnoty prečítate šípkami vľavo a vpravo.'],
    'range.1D': ['1 day', '1 deň'], 'range.1W': ['1 week', '1 týždeň'], 'range.1M': ['1 month', '1 mesiac'],
    'range.6M': ['6 months', '6 mesiacov'], 'range.1Y': ['1 year', '1 rok'], 'range.YTD': ['this year', 'tento rok'], 'range.MAX': ['everything', 'všetko'],

    'market.none': ['Market data is not available right now.', 'Trhové dáta teraz nie sú dostupné.'],
    'market.fear': ['VIX (nervousness)', 'VIX (nervozita)'],
    'sector.Technology': ['Technology', 'Technológie'], 'sector.Financials': ['Financials', 'Financie'], 'sector.Energy': ['Energy', 'Energetika'],
    'sector.Healthcare': ['Healthcare', 'Zdravotníctvo'], 'sector.Consumer Discretionary': ['Consumer', 'Spotreba'], 'sector.Consumer Staples': ['Staples', 'Základný tovar'],
    'sector.Industrials': ['Industry', 'Priemysel'], 'sector.Materials': ['Materials', 'Materiály'], 'sector.Real Estate': ['Real estate', 'Nehnuteľnosti'],
    'sector.Utilities': ['Utilities', 'Sieťové služby'], 'sector.Communication Services': ['Communication', 'Komunikácie'],

    'alerts.none': ['No alerts yet.', 'Zatiaľ žiadne upozornenia.'],
    'alerts.add': ['Add alert', 'Pridať upozornenie'],
    'alerts.new': ['New alert', 'Nové upozornenie'],
    'alerts.lead': ['Invest compares your positions with these limits when you open the page and during the automatic analysis. It shows the result here; it does not send messages.', 'Invest porovná pozície s týmito limitmi pri otvorení stránky a pri automatickej analýze. Výsledok ukáže tu, správy neposiela.'],
    'alerts.symbol': ['Symbol', 'Symbol'],
    'alerts.symbol.help': ['For example AAPL', 'Napríklad AAPL'],
    'alerts.tp': ['Profit reaches', 'Zisk dosiahne'],
    'alerts.sl': ['Loss reaches', 'Strata dosiahne'],
    'alerts.sl.help': ['A negative number', 'Záporné číslo'],
    'alerts.trail': ['Drop from the highest profit', 'Pokles z najvyššieho zisku'],
    'alerts.saved': ['Alert for {symbol} saved.', 'Upozornenie pre {symbol} je uložené.'],
    'alerts.removed': ['Alert for {symbol} removed.', 'Upozornenie pre {symbol} je odstránené.'],
    'alerts.active': ['Your alerts', 'Vaše upozornenia'],
    'alerts.hit': ['Limit reached', 'Limit dosiahnutý'],
    'alerts.waiting': ['Watching', 'Sleduje sa'],
    'alerts.paused': ['Paused', 'Pozastavené'],
    'alerts.notheld': ['Not in the portfolio', 'Nie je v portfóliu'],
    'alerts.state': ['State', 'Stav'],
    'alerts.profit': ['Profit', 'Zisk'],
    'alerts.loss': ['Loss', 'Strata'],
    'alerts.drop': ['Drop', 'Pokles'],
    'alerts.removeOne': ['Remove alert for {symbol}', 'Odstrániť upozornenie pre {symbol}'],
    'kind.take_profit': ['{symbol}: profit {pnl} reached the limit {limit}', '{symbol}: zisk {pnl} dosiahol limit {limit}'],
    'kind.stop_loss': ['{symbol}: loss {pnl} reached the limit {limit}', '{symbol}: strata {pnl} dosiahla limit {limit}'],
    'kind.trailing_stop': ['{symbol}: profit fell from its peak, now {pnl}', '{symbol}: zisk klesol z maxima, teraz {pnl}'],

    'schedule.on': ['On', 'Zapnutá'],
    'schedule.off': ['Off', 'Vypnutá'],
    'schedule.every': ['Every {time}', 'Každých {time}'],
    'schedule.next': ['next {time}', 'ďalšia {time}'],
    'schedule.offText': ['Turn it on under Schedule.', 'Zapnete ju v časti Plán.'],
    'schedule.title': ['Automatic analysis', 'Automatická analýza'],
    'schedule.lead': ['Runs only while Invest is running on this computer. Each analysis is stored and adds a point to the chart.', 'Beží iba vtedy, keď je Invest spustený v tomto počítači. Každá analýza sa uloží a pridá bod do grafu.'],
    'schedule.enable': ['Run analysis automatically', 'Spúšťať analýzu automaticky'],
    'schedule.start': ['Start with one right away', 'Prvú spustiť hneď'],
    'schedule.start.help': ['Also each time Invest starts.', 'Aj pri každom spustení Investu.'],
    'schedule.interval': ['How often', 'Ako často'],
    'schedule.saved': ['Schedule saved.', 'Plán je uložený.'],
    'schedule.nextrun': ['Next analysis', 'Ďalšia analýza'],
    'schedule.lastrun': ['Last analysis', 'Posledná analýza'],
    'schedule.failed': ['failed', 'zlyhala'],
    'schedule.error': ['Reason', 'Dôvod'],
    'schedule.running': ['running now', 'práve beží'],
    'min': ['{n} min', '{n} min'],
    'hour': ['{n} h', '{n} h'],

    'runs.none': ['No analysis yet.', 'Zatiaľ žiadna analýza.'],
    'runs.when': ['When', 'Kedy'],
    'runs.value': ['Value', 'Hodnota'],
    'runs.change': ['Change', 'Zmena'],
    'runs.risk': ['Risk', 'Riziko'],

    'col.symbol': ['Symbol', 'Symbol'],
    'col.qty': ['Quantity', 'Množstvo'],
    'col.avg': ['Average cost', 'Priemerná cena'],
    'col.price': ['Price', 'Cena'],
    'col.value': ['Value', 'Hodnota'],
    'col.share': ['Share', 'Podiel'],
    'col.pnl': ['Profit / loss', 'Zisk / strata'],
    'pos.none': ['No positions yet. Connect your broker and load them.', 'Zatiaľ žiadne pozície. Pripojte brokera a načítajte ich.'],
    'pos.caption': ['Positions', 'Pozície'],

    'news.title': ['News', 'Správy'],
    'news.none': ['No recent news.', 'Žiadne nové správy.'],
    'news.load': ['Load news', 'Načítať správy'],
    'news.lead': ['Headlines from Yahoo Finance for your holdings and followed symbols.', 'Titulky z Yahoo Finance k vašim pozíciám a sledovaným symbolom.'],

    'rep.list': ['Stored analyses', 'Uložené analýzy'],
    'rep.pick': ['Choose an analysis from the list.', 'Vyberte analýzu zo zoznamu.'],
    'rep.of': ['Analysis from {date}', 'Analýza z {date}'],
    'rep.warnings': ['Warnings', 'Upozornenia'],
    'rep.nowarnings': ['Everything is within your limits.', 'Všetko je v rámci vašich limitov.'],
    'rep.proposals': ['Proposals', 'Návrhy'],
    'rep.noproposals': ['No buy or sell proposals.', 'Žiadne návrhy na nákup ani predaj.'],
    'rep.note': ['Proposals come from simple indicators. They are not advice and nothing is ordered.', 'Návrhy vychádzajú z jednoduchých ukazovateľov. Nie sú odporúčaním a nič sa neobjednáva.'],
    'rep.holdings': ['Largest positions', 'Najväčšie pozície'],
    'rep.raw': ['Raw data (JSON)', 'Surové dáta (JSON)'],
    'rep.why': ['Why', 'Prečo'],
    'rep.action': ['Action', 'Krok'],
    'rep.var': ['Likely worst day', 'Pravdepodobný najhorší deň'],
    'rep.var.help': ['Rough estimate for 95 of 100 days. It assumes your stocks move like a broad index (15 % a year); it is not measured from them.', 'Hrubý odhad pre 95 zo 100 dní. Predpokladá, že sa akcie hýbu ako široký index (15 % ročne), nemeria sa z nich.'],
    'act.buy': ['Buy', 'Kúpiť'], 'act.sell': ['Sell', 'Predať'], 'act.trim': ['Reduce', 'Znížiť'], 'act.add': ['Add', 'Prikúpiť'], 'act.hold': ['Hold', 'Držať'],
    'v.stop_loss': ['{symbol} is down {n} % (warning from {limit} %)', '{symbol} je v strate {n} % (upozornenie od {limit} %)'],
    'v.max_pos': ['{n} % of the portfolio is in one position (limit {limit} %)', '{n} % portfólia je v jednej pozícii (limit {limit} %)'],
    'v.max_positions': ['You hold {n} positions (limit {limit})', 'Držíte {n} pozícií (limit {limit})'],

    'set.search': ['Search settings', 'Hľadať v nastaveniach'],
    'set.none': ['No setting matches the search.', 'Hľadaniu nezodpovedá žiadne nastavenie.'],
    'set.advanced': ['More options', 'Ďalšie možnosti'],
    'set.reset': ['Use default: {value}', 'Vrátiť predvolené: {value}'],
    'set.resetOne': ['Use default for {name}', 'Vrátiť predvolené: {name}'],
    'set.on': ['on', 'zapnuté'], 'set.off': ['off', 'vypnuté'], 'set.empty': ['none', 'žiadne'],
    'set.env': ['Set by an environment variable of this computer, which wins over this page.', 'Určuje premenná prostredia tohto počítača, má prednosť pred touto stránkou.'],
    'set.dirty': ['Unsaved changes: {n}', 'Neuložené zmeny: {n}'],
    'set.discard': ['Discard', 'Zahodiť'],
    'set.saved': ['Settings saved and in use.', 'Nastavenia sú uložené a platia.'],
    'set.file': ['Settings file: {path}', 'Súbor s nastaveniami: {path}'],
    'set.invalid': ['Check the highlighted field: {name}', 'Skontrolujte označené pole: {name}'],
    'set.leave': ['You have unsaved changes.', 'Máte neuložené zmeny.'],

    'br.add': ['Add Trading 212 account', 'Pridať účet Trading 212'],
    'br.name': ['Name', 'Názov'],
    'br.server': ['Account type', 'Typ účtu'],
    'br.live': ['Real account', 'Skutočný účet'],
    'br.demo': ['Practice account', 'Cvičný účet'],
    'br.custom': ['Own address', 'Vlastná adresa'],
    'br.key': ['API key', 'API kľúč'],
    'br.secret': ['API secret', 'Tajný kľúč (secret)'],
    'br.stored': ['Stored. Type to replace.', 'Uložený. Nový ho nahradí.'],
    'br.empty': ['Not entered', 'Nezadaný'],
    'br.enabled': ['Use this account', 'Používať tento účet'],
    'br.readonly': ['Read only', 'Iba čítanie'],
    'br.readonly.help': ['The engine never sends orders through this account.', 'Jadro cez tento účet nikdy nepošle pokyn.'],
    'br.none': ['No account yet.', 'Zatiaľ žiadny účet.'],
    'br.unsupported': ['{kind} cannot be read in this version. The entry is kept.', '{kind} táto verzia nevie načítať. Záznam zostáva uložený.'],
    'br.storage': ['Keys are stored unencrypted in the settings file, readable by your user account. They are sent only to Trading 212.', 'Kľúče sú uložené nešifrované v súbore s nastaveniami, ktorý číta váš používateľský účet. Posielajú sa iba do Trading 212.'],
    'br.removeOne': ['Remove account {name}', 'Odstrániť účet {name}'],
    'br.default': ['Main account', 'Hlavný účet'],
    'br.dup': ['Two accounts have the same name.', 'Dva účty majú rovnaký názov.'],

    'live.title': ['Turn safe mode off?', 'Vypnúť bezpečný režim?'],
    'live.text': ['Safe mode makes the engine refuse every order. This version has no button or command that sends orders, so you gain nothing by turning it off. If another program uses this engine, orders with real money become possible within your limits.', 'V bezpečnom režime jadro odmietne každý pokyn. Táto verzia nemá tlačidlo ani príkaz na odoslanie pokynu, vypnutím teda nič nezískate. Ak jadro používa iný program, pokyny so skutočnými peniazmi budú v rámci vašich limitov možné.'],
    'live.ok': ['Turn off and save', 'Vypnúť a uložiť'],
    'live.keep': ['Keep safe mode', 'Nechať zapnutý'],

    'data.title': ['Your analyses as data', 'Vaše analýzy ako dáta'],
    'data.lead': ['Download stored analyses as JSONL, for example for a spreadsheet or for training a model. The file contains your portfolio values, so share it carefully.', 'Stiahnite uložené analýzy vo formáte JSONL, napríklad do tabuľky alebo na trénovanie modelu. Súbor obsahuje hodnoty vášho portfólia, zdieľajte ho opatrne.'],
    'data.runs': ['Analyses', 'Analýzy'],
    'data.merged': ['Merged records', 'Pripojené záznamy'],
    'data.file': ['File', 'Súbor'],
    'data.export': ['Download JSONL', 'Stiahnuť JSONL'],
    'data.exported': ['Data downloaded.', 'Dáta sú stiahnuté.'],
    'data.merge': ['Add data from another computer', 'Pridať dáta z iného počítača'],
    'data.merge.lead': ['Records you already have are skipped.', 'Záznamy, ktoré už máte, sa preskočia.'],
    'data.choose': ['JSONL file', 'Súbor JSONL'],
    'data.paste': ['Or paste the text', 'Alebo vložte text'],
    'data.go': ['Add data', 'Pridať dáta'],
    'data.result': ['{added} added, {skipped} skipped.', 'Pridané: {added}, preskočené: {skipped}.'],
    'data.empty': ['Choose a file or paste text first.', 'Najprv vyberte súbor alebo vložte text.'],
    'data.badline': ['Line {n} is not valid JSON.', 'Riadok {n} nie je platný JSON.'],

    'tax.title': ['Slovak tax on share sales', 'Daň z predaja akcií'],
    'tax.lead': ['Estimates tax and health contributions on shares sold within one year, and which open losses would lower them. For Slovak tax residents. Not tax advice.', 'Odhadne daň a zdravotné odvody z akcií predaných do jedného roka a ukáže, ktoré otvorené straty by ich znížili. Nie je to daňové poradenstvo.'],
    'tax.gains': ['Profit from sales this year', 'Zisk z predajov tento rok'],
    'tax.gains.help': ['Only shares held one year or less. Take it from the broker’s report.', 'Iba akcie držané najviac rok. Údaj je vo výpise od brokera.'],
    'tax.losses': ['Loss from sales this year', 'Strata z predajov tento rok'],
    'tax.losses.help': ['Same group. A loss above the profit is not recognised.', 'Rovnaká skupina. Strata nad výšku zisku sa neuznáva.'],
    'tax.other': ['Other tax base (e.g. salary)', 'Iný základ dane (napr. mzda)'],
    'tax.other.help': ['Decides the rate: 19, 25, 30 or 35 % in 2026.', 'Určuje sadzbu: v roku 2026 je 19, 25, 30 alebo 35 %.'],
    'tax.more': ['Rates and year', 'Sadzby a rok'],
    'tax.exemption': ['Exempt amount', 'Oslobodená suma'],
    'tax.year': ['Tax year', 'Daňový rok'],
    'tax.auto': ['automatic', 'automaticky'],
    'tax.rate': ['Fixed income tax rate', 'Pevná sadzba dane'],
    'tax.health': ['Health contribution', 'Zdravotné odvody'],
    'tax.go': ['Calculate', 'Vypočítať'],
    'tax.remember': ['Remember my entries', 'Zapamätať údaje'],
    'tax.remembered': ['Entries remembered in this browser.', 'Údaje si pamätá tento prehliadač.'],
    'tax.before': ['To pay now', 'Zaplatíte teraz'],
    'tax.after': ['After selling the losses', 'Po predaji strát'],
    'tax.saving': ['You would save', 'Ušetrili by ste'],
    'tax.base': ['Tax base', 'Základ dane'],
    'tax.positions': ['Open losses', 'Otvorené straty'],
    'tax.loss': ['Loss', 'Strata'],
    'tax.held': ['Held (days)', 'Držané (dni)'],
    'tax.useful': ['Counts', 'Započíta sa'],
    'tax.result': ['Result', 'Výsledok'],
    'tax.none': ['No open position is at a loss.', 'Žiadna otvorená pozícia nie je v strate.'],
    'tax.sellby': ['Sell by {date} to count for {year}.', 'Na započítanie do roku {year} predajte do {date}.'],
    'tax.s.long': ['Held over a year, not taxed', 'Držané nad rok, nezdaňuje sa'],
    'tax.s.no': ['Would not lower the tax', 'Daň by neznížila'],
    'tax.s.part': ['Part of it helps', 'Pomôže čiastočne'],
    'tax.s.yes': ['Helps', 'Pomôže'],
    'tax.n1': ['Open positions are converted to euro at today’s rate. The tax return needs the rates set by law.', 'Otvorené pozície sa prepočítajú na eurá dnešným kurzom. V priznaní použite kurzy podľa zákona.'],
    'tax.n2': ['The one-year rule applies to securities admitted to a regulated market for over a year. The exact anniversary is still taxed.', 'Ročný test platí pre cenné papiere prijaté na regulovaný trh dlhšie ako rok. Presné výročie sa ešte zdaňuje.'],
    'tax.n3': ['Check the health contribution rate with your insurer.', 'Sadzbu zdravotných odvodov si overte v zdravotnej poisťovni.'],
    'tax.text': ['Text version (English)', 'Textová verzia (anglicky)'],

    'help.title': ['Help and updates', 'Pomoc a aktualizácie'],
    'help.update': ['Updates', 'Aktualizácie'],
    'help.update.lead': ['Asks GitHub for the latest version. It is installed only when you confirm it.', 'Zistí na GitHube najnovšiu verziu. Nainštaluje sa, až keď to potvrdíte.'],
    'help.update.go': ['Check for updates', 'Skontrolovať aktualizácie'],
    'help.update.install': ['Install the update', 'Nainštalovať aktualizáciu'],
    'help.update.busy': ['Downloading and checking the update…', 'Aktualizácia sa sťahuje a overuje…'],
    'help.update.done': ['Version {version} is installed. Close Invest and start it again.', 'Verzia {version} je nainštalovaná. Zavrite Invest a spustite ho znova.'],
    'help.update.failed': ['The update was not installed: {error}', 'Aktualizácia sa nenainštalovala: {error}'],
    'help.update.open': ['Open downloads', 'Otvoriť stránku na stiahnutie'],
    'help.update.new': ['Update available: {latest} (you have {current}).', 'Je dostupná verzia {latest} (máte {current}).'],
    'help.update.ok': ['You have the latest version ({current}).', 'Máte najnovšiu verziu ({current}).'],
    'help.update.never': ['No version has been released yet. You have {current}.', 'Zatiaľ nevyšla žiadna verzia. Máte {current}.'],
    'help.update.fail': ['The check failed: {error}', 'Kontrola zlyhala: {error}'],
    'help.privacy': ['Where your data goes', 'Kam idú vaše dáta'],
    'help.p1': ['Portfolio, settings and analyses stay on this computer. There is no telemetry.', 'Portfólio, nastavenia a analýzy zostávajú v tomto počítači. Nič sa nemeria.'],
    'help.p2': ['Yahoo Finance receives the symbols you hold or follow, to return prices and news.', 'Yahoo Finance dostane symboly, ktoré držíte alebo sledujete, aby vrátil ceny a správy.'],
    'help.p3': ['Trading 212 receives your API key when you sync.', 'Trading 212 dostane váš API kľúč pri načítaní.'],
    'help.links': ['Project', 'Projekt'],
    'help.source': ['Source code and guide', 'Zdrojový kód a návod'],
    'help.issues': ['Report a problem', 'Nahlásiť problém'],
    'help.issues.help': ['Do not include keys or account data.', 'Neuvádzajte kľúče ani údaje o účte.'],
    'help.signout': ['Sign out', 'Odhlásiť'],

    'login.title': ['Sign in', 'Prihlásenie'],
    'login.text': ['Open the address that Invest printed when it started. It signs you in.', 'Otvorte adresu, ktorú Invest vypísal pri spustení. Prihlási vás.'],
    'login.alt': ['Or enter the access key', 'Alebo zadajte prístupový kľúč'],
    'login.key': ['Access key', 'Prístupový kľúč'],
    'login.key.help': ['engine_api_key in internal_keys.json, next to the settings file. It is kept until you close this tab.', 'engine_api_key v súbore internal_keys.json vedľa súboru s nastaveniami. Zostane do zatvorenia karty.'],
    'login.go': ['Sign in', 'Prihlásiť'],

    'msg.analyzed': ['Analysis finished.', 'Analýza je hotová.'],
    'msg.synced': ['{account}: {n} positions, {cash} in cash', '{account}: pozície {n}, hotovosť {cash}'],
    'msg.syncfail': ['{account}: {error}', '{account}: {error}'],
    'msg.failed': ['That did not work: {error}', 'Nepodarilo sa: {error}'],
    'msg.server': ['Invest is not running. Start it again and reload this page.', 'Invest nebeží. Spustite ho znova a obnovte stránku.'],
    'msg.nobroker': ['Connect a broker account first.', 'Najprv pripojte účet u brokera.'],
  };

  const LANGS = ['en', 'sk', 'cs', 'de', 'pl', 'hu', 'uk', 'es', 'fr', 'it'];
  const LOCALES = { en: 'en-US', sk: 'sk-SK', cs: 'cs-CZ', de: 'de-DE', pl: 'pl-PL', hu: 'hu-HU', uk: 'uk-UA', es: 'es-ES', fr: 'fr-FR', it: 'it-IT' };
  const EXTRA = window.UI_EXTRA || {};
  const ACCENTS = ['green', 'blue', 'violet', 'orange'];
  const read = (key) => { try { return localStorage.getItem('invest.' + key); } catch (_) { return null; } };
  const store = (key, value) => { try { localStorage.setItem('invest.' + key, value); } catch (_) { /* private mode */ } };

  const prefs = {
    lang: LANGS.includes(read('lang')) ? read('lang') : 'system',
    theme: ['light', 'dark'].includes(read('theme')) ? read('theme') : 'system',
    accent: ACCENTS.includes(read('accent')) ? read('accent') : 'green',
  };
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;

  const lang = () => {
    if (prefs.lang !== 'system') return prefs.lang;
    for (const tag of navigator.languages || [navigator.language]) {
      const code = String(tag || '').slice(0, 2).toLowerCase();
      if (LANGS.includes(code)) return code;
    }
    return 'en';
  };
  const locale = () => LOCALES[lang()];
  /** Pick from an [English, Slovak] pair; other languages are keyed by the English text. */
  const pick = (pair) => {
    if (!Array.isArray(pair)) return pair || '';
    const code = lang();
    if (code === 'sk') return pair[1];
    return (EXTRA[code] && EXTRA[code][pair[0]]) || pair[0];
  };
  const has = (key) => Object.prototype.hasOwnProperty.call(TEXT, key);
  const t = (key, values = {}) =>
    (has(key) ? pick(TEXT[key]) : key).replace(/\{(\w+)\}/g, (all, name) => (name in values ? String(values[name]) : all));

  function apply() {
    if (root.lang !== lang()) {
      // Firefox reads number fields by the page language: "0,3" would become
      // empty in English. Put the values back after the change.
      const numbers = [...document.querySelectorAll('input[type="number"]')].map((el) => [el, el.value]);
      root.lang = lang();
      for (const [el, value] of numbers) el.value = value;
    }
    root.dataset.theme = prefs.theme === 'system' ? (dark.matches ? 'dark' : 'light') : prefs.theme;
    root.dataset.accent = prefs.accent;
  }
  /** Fill the static texts of the page. */
  function translate(scope = document) {
    document.title = t('app.title');
    for (const el of scope.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
    for (const el of scope.querySelectorAll('[data-t-label]')) el.setAttribute('aria-label', t(el.dataset.tLabel));
    for (const el of scope.querySelectorAll('[data-t-hint]')) el.setAttribute('placeholder', t(el.dataset.tHint));
  }
  function set(key, value) {
    prefs[key] = value;
    store(key, value);
    apply();
  }
  dark.addEventListener('change', apply);
  apply();
  return { t, has, pick, lang, locale, prefs, set, translate, store, read, ACCENTS, TEXT, LANGS };
})();

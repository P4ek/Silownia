// Finanse → Majątek: gotówka (główna kwota) i dwa osobne konta – Inwestycje i Side hustle – których salda NIE wliczają się
// do gotówki. Tabela majatek_ruchy: jeden wiersz = wpłata (+) albo wypłata (−) na koncie; saldo konta = suma jego kwot.
// Tylko konta z FINANSE_DOSTEP_IDS (dostęp ustawia start.js). Dane wczytywane raz, przy pierwszym wejściu na ekran.
// Korzysta z pomocniczych funkcji finanse.js (kwoty, daty, usuwanie w dwóch stuknięciach, listy kluczowane).
// Side hustle = ręczne ruchy + pieniądze w telefonach na stanie + wolne środki z Flip Huba (funkcja stan_flipow w projekcie flipy).
// Stałe ruchy (majatek_automaty, np. co poniedziałek −200 zł na jedzenie) dopisuje Edge Function majatek-automaty;
// takie wiersze mają automat_id, a apka pokazuje o nich komunikat po wejściu (majSprawdzAutomaty z start.js).

const navMajatek = document.getElementById("nav-majatek");

const MAJ_KONTA = {
  gotowka: { nazwa: "Gotówka", dodaj: "Dodaj pieniądze", opis: "Wlicza się do majątku." },
  inwestycje: { nazwa: "Inwestycje", dodaj: "Inwestycje", opis: "Osobno od gotówki – nie zmienia głównej kwoty." },
  side_hustle: { nazwa: "Side hustle", dodaj: "Side hustle", opis: "Osobno od gotówki – nie zmienia głównej kwoty." }
};
const MAJ_NA_STRONIE = { gotowka: 15, inwestycje: 6, side_hustle: 6 };
const MAJ_MIESIACE_W = ["styczniu", "lutym", "marcu", "kwietniu", "maju", "czerwcu", "lipcu", "sierpniu", "wrześniu", "październiku", "listopadzie", "grudniu"];
const MAJ_KLUCZ_OTWARTE = "majatek-otwarte"; // localStorage: które osobne konta są rozwinięte

let majDostep = false;
let majWczytane = false;
let majLadowanie = false;
let majRuchy = [];              // [{ id, konto, data, kwota, opis }] malejąco po dacie
let majPokazane = Object.assign({}, MAJ_NA_STRONIE);
let majOknoKonto = "gotowka";
let majKierunek = 1;            // 1 = dodaję, -1 = odejmuję
let majZapisTrwa = false;
let majNowyId = null;           // świeżo dodany wiersz dostaje animację wjazdu

// Akcje (Inwestycje): pozycje z inwestycje_pozycje, ceny z Edge Function ceny-akcji
const MAJ_ODSWIEZANIE_MS = 5 * 60 * 1000; // tyle samo trzyma cache funkcji
// Kolory spółek w podziale portfela (OKLCH L 0,58–0,66, sprawdzone walidatorem palety na tle #101217); od 7. spółki szare "Inne"
const MAJ_KOLORY_SPOLEK = ["#24ab7e", "#6674de", "#c48225", "#d1528b", "#1f99c7", "#9957c4"];
const MAJ_KOLOR_INNE = "#5d636e";
let majPozycje = [];            // [{ id, symbol, ilosc }]
let majCeny = {};               // symbol -> { nazwa, waluta, cena, zmiana_proc, pobrano }
let majKursy = { PLN: 1 };      // waluta -> kurs PLN (NBP)
let majCenyStan = "brak";       // "brak" | "laduje" | "ok" | "blad"
let majRynek = "us";            // rynek w formularzu: "us" | "pl" (GPW = sufiks .WA) | "krypto" (CoinGecko: symbol CG:<id>:<TICKER>)
let majKryptoWybor = null;      // moneta wybrana z podpowiedzi: { id, symbol, nazwa, ranga }
let majKryptoPodpowiedzi = [];
let majKryptoSzukanie = 0;      // numer zapytania; spóźnione odpowiedzi są pomijane
let majKryptoTimer = null;
let majAkcjeZapisTrwa = false;
let majNowaPozycja = null;

// Flip Hub i stałe ruchy
let majFlipKlucz = null;        // z flip_hub_polaczenie; null = konto niepołączone
let majFlip = null;             // { w_telefonach, wolne, na_stanie, sprzedane, zysk, pobrano }
let majFlipStan = "brak";       // "brak" | "laduje" | "ok" | "blad"
let majAutomaty = [];           // [{ id, konto, kwota, opis, dzien_tygodnia, godzina, od_daty }]
// Budżety z Oszczędności pobrane z gotówki (budzety_pobrania, Edge Function majatek-automaty), jeszcze nierozliczone
let majPobrania = [];           // [{ kategoria, okres_od, okres_do, kwota, miesieczny }]
const MAJ_KLUCZ_AUTOMAT = "majatek-automat-widziany"; // localStorage: id ostatniego pokazanego ruchu z automatu
const MAJ_DNI_SKROT = ["", "pn", "wt", "śr", "czw", "pt", "sob", "nd"];
// Budżet tygodnia dla ekranu Dziś: tygodniowe budżety pobrane z gotówki w tym tygodniu + ich wydatki od poniedziałku;
// null = brak pobranych budżetów albo brak dostępu (majWczytajBudzetTygodnia ze start.js i po zmianie wydatków)
let majBudzetTygodnia = null;   // { opis, kategoria, budzet, wydano }

// Wykres gotówki w czasie (Chart.js): jedna seria, saldo na koniec dnia; kolor sprawdzony walidatorem dla tła #101217
const MAJ_KOLOR_WYKRESU = "#ba882e";
let majWykres = null;
let majZakres = 0;              // dni wstecz od dziś; 0 = od pierwszego wpisu

const majEl = {
  gotowka: document.getElementById("maj-gotowka"),
  fakty: document.getElementById("maj-fakty"),
  historiaLicznik: document.getElementById("maj-historia-licznik"),
  okno: document.getElementById("maj-okno"),
  oknoTytul: document.getElementById("maj-okno-tytul"),
  oknoOpis: document.getElementById("maj-okno-opis"),
  kierunek: document.getElementById("maj-kierunek"),
  kwota: document.getElementById("maj-kwota"),
  opis: document.getElementById("maj-opis"),
  data: document.getElementById("maj-data"),
  zapisz: document.getElementById("maj-zapisz")
};

function ustawDostepMajatku(dostep) {
  majDostep = dostep;
  navMajatek.hidden = !dostep;
  // Side hustle tylko dla kont z SIDE_HUSTLE_DOSTEP_IDS – reszta nie widzi przycisku ani kafla (css/majatek.css, .maj-bez-sh)
  const uid = sesjaUzytkownika && sesjaUzytkownika.user ? sesjaUzytkownika.user.id : null;
  document.getElementById("widok-majatek").classList.toggle("maj-bez-sh", !SIDE_HUSTLE_DOSTEP_IDS.includes(uid));
  if (!dostep) {
    majRuchy = [];
    majPozycje = [];
    majCeny = {};
    majKursy = { PLN: 1 };
    majCenyStan = "brak";
    majFlipKlucz = null;
    majFlip = null;
    majFlipStan = "brak";
    majAutomaty = [];
    majPobrania = [];
    majBudzetTygodnia = null;
    majWczytane = false;
    if (navMajatek.classList.contains("aktywny")) {
      document.querySelector('.nav-btn[data-widok="widok-dodaj"]').click();
    }
  }
}

// ----- Pomocnicze -----
function majRuchyKonta(konto) {
  return majRuchy.filter(function (r) { return r.konto === konto; });
}

function majSaldo(konto) {
  return Math.round(finSuma(majRuchyKonta(konto)) * 100) / 100;
}

// Zmiana salda w bieżącym miesiącu
function majWMiesiacu(konto) {
  const poczatek = dzisiaj().slice(0, 8) + "01";
  return finSuma(majRuchyKonta(konto).filter(function (r) { return r.data >= poczatek; }));
}

function majZeZnakiem(n) {
  return (n > 0 ? "+" : "") + finZl(n);
}

function majSortuj() {
  majRuchy.sort(function (a, b) { return a.data === b.data ? b.id - a.id : (a.data < b.data ? 1 : -1); });
}

// ----- Wczytywanie -----
async function majWejscie() {
  if (!majDostep || majWczytane) return;
  majWczytane = true;
  majLadowanie = true;
  renderMajatek();
  const [ruchy, pozycje, flip, automaty, pobrania] = await Promise.all([
    db.from("majatek_ruchy")
      .select("id, konto, data, kwota, opis, automat_id, budzet_pobranie_id")
      .eq("user_id", finUid())
      .order("data", { ascending: false })
      .order("id", { ascending: false }),
    db.from("inwestycje_pozycje").select("id, symbol, ilosc").eq("user_id", finUid()).order("symbol"),
    db.from("flip_hub_polaczenie").select("klucz").eq("user_id", finUid()).maybeSingle(),
    db.from("majatek_automaty").select("id, konto, kwota, opis, dzien_tygodnia, godzina, od_daty")
      .eq("user_id", finUid()).eq("aktywny", true).order("id"),
    db.from("budzety_pobrania").select("kategoria, okres_od, okres_do, kwota, miesieczny")
      .eq("user_id", finUid()).eq("rozliczone", false)
  ]);
  majLadowanie = false;
  const error = ruchy.error || pozycje.error;
  if (error) {
    console.error(error);
    majWczytane = false;
    pokazToast("Nie udało się wczytać majątku.", "blad");
    renderMajatek();
    return;
  }
  majRuchy = (ruchy.data || []).map(function (r) { return Object.assign({}, r, { kwota: Number(r.kwota) }); });
  majPozycje = (pozycje.data || []).map(function (p) { return Object.assign({}, p, { ilosc: Number(p.ilosc) }); });
  majFlipKlucz = flip.data ? flip.data.klucz : null;
  majAutomaty = (automaty.data || []).map(function (a) { return Object.assign({}, a, { kwota: Number(a.kwota) }); });
  majPobrania = (pobrania.data || []).map(function (p) { return Object.assign({}, p, { kwota: Number(p.kwota) }); });
  renderMajatek();
  majOdswiezCeny();
  majOdswiezFlipy();
}

// ----- Flip Hub: pieniądze w telefonach na stanie (zakup + koszty) i wolne środki do salda Side hustle -----
async function majOdswiezFlipy() {
  if (!majFlipKlucz || majFlipStan === "laduje") return;
  majFlipStan = "laduje";
  renderMajFlipStan();
  try {
    const odp = await fetch(FLIP_HUB_URL + "/rest/v1/rpc/stan_flipow", {
      method: "POST",
      headers: { apikey: FLIP_HUB_KEY, Authorization: "Bearer " + FLIP_HUB_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ klucz: majFlipKlucz })
    });
    const dane = odp.ok ? await odp.json() : null;
    if (!dane) throw new Error("Flip Hub: " + odp.status);
    majFlip = {
      w_telefonach: Number(dane.w_telefonach) || 0,
      wolne: dane.wolne_srodki == null ? null : Number(dane.wolne_srodki) || 0,  // null = funkcja jeszcze bez wolnych środków
      na_stanie: Number(dane.na_stanie) || 0,
      sprzedane: Number(dane.sprzedane) || 0,
      zysk: Number(dane.zysk) || 0,
      pobrano: Date.now()
    };
    majFlipStan = "ok";
  } catch (e) {
    console.error(e);
    majFlipStan = "blad";
  }
  renderMajKafel("side_hustle");
}

function renderMajFlipStan() {
  const btn = document.getElementById("maj-flip-odswiez");
  btn.hidden = !majFlipKlucz;
  btn.disabled = majFlipStan === "laduje";
  btn.classList.toggle("maj-ceny-blad", majFlipStan === "blad");
  btn.textContent = majFlipStan === "laduje" ? "Pobieram z Flip Huba…"
    : majFlipStan === "blad" ? "Nie udało się pobrać z Flip Huba · Ponów"
    : majFlip ? "Z Flip Huba o " + new Date(majFlip.pobrano).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }) + " · Odśwież"
    : "Pobierz z Flip Huba";
}

// ----- Stałe ruchy: komunikat o świeżych wpisach z automatu (np. poniedziałkowe −200 zł na jedzenie i zwrot reszty) -----
// Wołane z start.js po ustaleniu dostępu i przy powrocie do apki; nowe wiersze trafiają też do wczytanej listy.
async function majSprawdzAutomaty() {
  if (!majDostep) return;
  let widziany = 0;
  try { widziany = Number(localStorage.getItem(MAJ_KLUCZ_AUTOMAT)) || 0; } catch (e) {}
  const { data, error } = await db.from("majatek_ruchy")
    .select("id, konto, data, kwota, opis, automat_id, budzet_pobranie_id")
    .eq("user_id", finUid())
    .or("automat_id.not.is.null,budzet_pobranie_id.not.is.null")
    .gt("id", widziany)
    .gte("data", isoZDaty(new Date(Date.now() - 8 * 86400000)))
    .order("id");
  if (error || !data || !data.length) return;
  const nowe = data.map(function (r) { return Object.assign({}, r, { kwota: Number(r.kwota) }); });
  try { localStorage.setItem(MAJ_KLUCZ_AUTOMAT, String(nowe[nowe.length - 1].id)); } catch (e) {}
  if (majWczytane && !majLadowanie) {
    const brakujace = nowe.filter(function (r) { return !majRuchy.some(function (x) { return x.id === r.id; }); });
    if (brakujace.length) {
      majRuchy = majRuchy.concat(brakujace);
      majSortuj();
      majNowyId = brakujace[brakujace.length - 1].id;
      renderMajatek();
    }
  }
  const konto = function (r) { return r.konto === "gotowka" ? "gotówki" : MAJ_KONTA[r.konto].nazwa; };
  // Rozliczenia poprzedniego okresu ("Zostało z: …" / "Ponad: …") i nowe pobrania
  const czyRozliczenie = function (r) { return /^(Zostało z|Ponad):/.test(r.opis || ""); };
  const pobrania = nowe.filter(function (r) { return !czyRozliczenie(r); });
  const reszta = Math.round(nowe.filter(czyRozliczenie).reduce(function (s, r) { return s + r.kwota; }, 0) * 100) / 100;
  let tekst = "";
  if (pobrania.length === 1) {
    const p = pobrania[0];
    tekst = p.opis + ": " + (p.kwota < 0 ? "odjęto " : "dodano ") + finZl(Math.abs(p.kwota)) + (p.kwota < 0 ? " z " : " do ") + konto(p) + ".";
  } else if (pobrania.length) {
    const suma = pobrania.reduce(function (s, r) { return s + r.kwota; }, 0);
    tekst = "Budżety: " + (suma < 0 ? "odjęto " : "dodano ") + finZl(Math.abs(suma)) + (suma < 0 ? " z " : " do ") + konto(pobrania[0]) +
      " (" + pobrania.map(function (r) { return r.opis.replace(/^Budżet( miesięczny)?: /, ""); }).join(", ") + ").";
  }
  if (reszta) {
    tekst += (tekst ? " " : "") + (reszta > 0
      ? "Z poprzedniego okresu zostało " + finZl(reszta) + " – wróciło do gotówki."
      : "Poprzedni okres ponad budżet o " + finZl(-reszta) + ".");
  }
  if (tekst) pokazToast(tekst, "sukces");
  if (majWczytane && !majLadowanie) majOdswiezPobrania();
  majWczytajBudzetTygodnia();
}

// Pigułki pod gotówką po nowym pobraniu albo rozliczeniu
async function majOdswiezPobrania() {
  const { data, error } = await db.from("budzety_pobrania").select("kategoria, okres_od, okres_do, kwota, miesieczny")
    .eq("user_id", finUid()).eq("rozliczone", false);
  if (error) return;
  majPobrania = (data || []).map(function (p) { return Object.assign({}, p, { kwota: Number(p.kwota) }); });
  renderMajatek();
}

// Budżet tygodnia (ekran Dziś): tygodniowe budżety pobrane z gotówki w tym tygodniu i wydatki ich kategorii od poniedziałku
async function majWczytajBudzetTygodnia() {
  if (!majDostep) return;
  const od = isoZDaty(poniedzialekTygodnia(new Date()));
  const { data: pobrania, error } = await db.from("budzety_pobrania").select("kategoria, kwota")
    .eq("user_id", finUid()).eq("miesieczny", false).eq("okres_od", od).order("kategoria");
  if (error || !pobrania || !pobrania.length) {
    majBudzetTygodnia = null;
    dzisDaneGotowe("budzet");
    return;
  }
  const kategorie = pobrania.map(function (p) { return p.kategoria; });
  const { data: wydatki, error: blad } = await db.from("wydatki").select("kwota")
    .eq("user_id", finUid()).in("kategoria", kategorie).gte("data", od).lte("data", finPrzesunDni(od, 6));
  if (blad) {
    console.error(blad);
    return;
  }
  majBudzetTygodnia = {
    opis: kategorie.length === 1 ? "Budżet: " + kategorie[0] : "Budżety tygodnia",
    kategoria: kategorie,
    budzet: pobrania.reduce(function (s, p) { return s + Number(p.kwota); }, 0),
    wydano: finSuma(wydatki || [])
  };
  dzisDaneGotowe("budzet");
}

// ----- Ceny akcji -----
// Pobiera ceny podanych symboli (domyślnie wszystkich pozycji); zwraca odpowiedź funkcji albo null przy błędzie
async function majPobierzCeny(symbole) {
  const { data, error } = await db.functions.invoke("ceny-akcji", { body: { symbole: symbole } });
  if (error || !data || data.error) {
    console.error(error || data);
    return null;
  }
  Object.assign(majCeny, data.ceny || {});
  Object.assign(majKursy, data.kursy || {});
  return data;
}

async function majOdswiezCeny() {
  if (!majPozycje.length || majCenyStan === "laduje") return;
  majCenyStan = "laduje";
  renderMajCenyStan();
  const wynik = await majPobierzCeny(majPozycje.map(function (p) { return p.symbol; }));
  majCenyStan = wynik ? "ok" : "blad";
  renderMajKafel("inwestycje");
  renderMajAkcje();
}

// Wartość pozycji w zł; null, gdy brak ceny albo kursu waluty
function majWartoscPozycji(p) {
  const c = majCeny[p.symbol];
  if (!c || !majKursy[c.waluta]) return null;
  return p.ilosc * c.cena * majKursy[c.waluta];
}

// Suma wartości i dzisiejszej zmiany pozycji z ceną; wyceniona = czy jest choć jedna cena
function majPortfel() {
  let wartosc = 0;
  let dzis = 0;
  let wyceniona = false;
  majPozycje.forEach(function (p) {
    const w = majWartoscPozycji(p);
    if (w === null) return;
    wyceniona = true;
    wartosc += w;
    const zm = majCeny[p.symbol].zmiana_proc;
    if (typeof zm === "number" && zm > -100) dzis += w * zm / (100 + zm);
  });
  return { wartosc: wartosc, dzis: dzis, wyceniona: wyceniona };
}

// Kolor spółki: wg kolejności dodania (id), więc nie zmienia się, gdy dochodzi nowa; od 7. spółki szary
function majKolorSpolki(symbol) {
  const wgId = majPozycje.slice().sort(function (a, b) { return a.id - b.id; });
  const i = wgId.findIndex(function (p) { return p.symbol === symbol; });
  return i >= 0 && i < MAJ_KOLORY_SPOLEK.length ? MAJ_KOLORY_SPOLEK[i] : MAJ_KOLOR_INNE;
}

// "CDR.WA" → "CDR", "CG:bitcoin:BTC" → "BTC" (starsze krypto z Yahoo: "BTC-USD" → "BTC"); rynek z sufiksu
function majTicker(symbol) {
  if (/^CG:/.test(symbol)) return symbol.split(":")[2];
  return symbol.replace(/\.WA$/, "").replace(/-USD$/, "");
}

function majCzyKrypto(symbol) {
  return /^CG:/.test(symbol) || /-USD$/.test(symbol);
}

// Tanie kryptowaluty (poniżej 1) z większą liczbą miejsc, żeby cena nie była zerem
function majFormatCeny(cena, waluta) {
  const n = Number(cena);
  const miejsca = n > 0 && n < 1 ? Math.min(8, 2 - Math.floor(Math.log10(n)) + 1) : 2;
  return n.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: miejsca }) + " " + waluta;
}

function majFormatProc(p) {
  return (p > 0 ? "+" : p < 0 ? "−" : "") + Math.abs(p).toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%";
}

// Liczba sztuk: przecinek albo kropka, do 6 miejsc; null dla pustej, błędnej lub ≤ 0
function majParsujIlosc(tekst) {
  const n = Number(String(tekst || "").replace(/\s/g, "").replace(",", "."));
  return isFinite(n) && n > 0 ? Math.round(n * 1e6) / 1e6 : null;
}

// ----- Wejście na ekran (jak flip-hub): kaskada od dołu, kwoty liczone od zera, paski rosną -----
const MAJ_WEJSCIE_MS = 2400;          // po tym czasie klasa wejścia znika (rozwijanie kafli wraca do własnej animacji)
const MAJ_LICZENIE_MS = 1200;
const MAJ_BEZ_RUCHU = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let majLiczOdZera = false;            // najbliższe narysowanie kwot z danymi liczy je od zera
let majWejscieTimer = null;

function majAnimujWejscie() {
  if (MAJ_BEZ_RUCHU) return;
  const widok = document.getElementById("widok-majatek");
  // Kolejność kaskady: tytuł, części bohatera, przełączniki, widoczne kafle kont, nagłówek i lista historii
  const kolejka = [widok.querySelector(".maj-tytul")]
    .concat(Array.from(widok.querySelectorAll(".maj-bohater > *, .maj-przelacz")))
    .concat(Array.from(widok.querySelectorAll(".maj-kafel:not([hidden]), .maj-wykres:not([hidden])")))
    .concat([widok.querySelector(".maj-sekcja-naglowek"), widok.querySelector(".maj-lista-glowna")]);
  kolejka.forEach(function (el, i) { if (el) el.style.setProperty("--i", i); });
  majNumerujWiersze();
  widok.classList.remove("maj-wejscie");
  void widok.offsetWidth; // ponowne odpalenie animacji przy każdym wejściu
  widok.classList.add("maj-wejscie");
  clearTimeout(majWejscieTimer);
  majWejscieTimer = setTimeout(function () { widok.classList.remove("maj-wejscie"); }, MAJ_WEJSCIE_MS);
  majLiczOdZera = true;
  if (majWczytane && !majLadowanie) renderMajatek();
}

// Wiersze list wjeżdżają po kaflach, co 50 ms (pierwsze 12 każdej listy)
function majNumerujWiersze() {
  document.querySelectorAll("#widok-majatek [data-lista], #widok-majatek .maj-akcje-lista").forEach(function (lista) {
    Array.from(lista.children).forEach(function (w, j) { w.style.setProperty("--j", Math.min(j, 12)); });
  });
}

// Kwota od zera w górę (1,2 s, mocne wyhamowanie jak we flip-hubie); potem zwykłe animujLiczbe działa od tej wartości
function majLicz(el, cel) {
  if (el._animacjaLiczby) cancelAnimationFrame(el._animacjaLiczby);
  let t0 = null;
  function klatka(teraz) {
    if (t0 === null) t0 = teraz;
    const p = Math.min(1, Math.max(0, (teraz - t0) / MAJ_LICZENIE_MS));
    const v = p < 1 ? Math.round(cel * (1 - Math.pow(1 - p, 4))) : cel;
    el._liczbaBiezaca = v;
    el.textContent = finKwota(v, true);
    el._animacjaLiczby = p < 1 ? requestAnimationFrame(klatka) : null;
  }
  el._animacjaLiczby = requestAnimationFrame(klatka);
}

function majPokazKwote(el, cel) {
  if (majLiczOdZera && !MAJ_BEZ_RUCHU) majLicz(el, cel);
  else animujLiczbe(el, cel, function (n) { return finKwota(n, true); });
}

// ----- Rysowanie -----
function renderMajatek() {
  renderMajGotowka();
  Object.keys(MAJ_KONTA).forEach(renderMajListe);
  renderMajKafel("inwestycje");
  renderMajKafel("side_hustle");
  renderMajAkcje();
  renderMajWykres();
  if (!majLadowanie && majWczytane) {
    majNumerujWiersze();
    majLiczOdZera = false;
  }
}

function renderMajGotowka() {
  if (majLadowanie && !majRuchy.length) {
    majEl.gotowka.textContent = "…";
    majEl.fakty.textContent = "";
    return;
  }
  const saldo = majSaldo("gotowka");
  majEl.gotowka.style.setProperty("--maj-znaki", finKwota(saldo, true).length);
  majPokazKwote(majEl.gotowka, saldo);
  majEl.gotowka.classList.toggle("maj-minus", saldo < 0);

  const ruchy = majRuchyKonta("gotowka");
  const fakty = [];
  if (ruchy.length) {
    const miesiac = majWMiesiacu("gotowka");
    fakty.push({ tekst: "w " + MAJ_MIESIACE_W[new Date().getMonth()], wartosc: majZeZnakiem(miesiac), klasa: majKlasaZnaku(miesiac) });
    const ostatni = ruchy[0];
    fakty.push({ tekst: "ostatnio", wartosc: ostatni.data === dzisiaj() ? "dziś" : finDzienMies(finDataZIso(ostatni.data)) });
  } else {
    fakty.push({ tekst: "Dodaj pierwszą kwotę, żeby zacząć liczyć.", wartosc: "" });
  }
  majAutomaty.filter(function (a) { return a.konto === "gotowka"; }).forEach(function (a) {
    const od = a.od_daty > dzisiaj() ? " od " + finDzienMies(finDataZIso(a.od_daty)) : "";
    fakty.push({
      tekst: a.opis.toLowerCase() + ", co " + MAJ_DNI_SKROT[a.dzien_tygodnia] + " " + a.godzina + ":00" + od,
      wartosc: majZeZnakiem(a.kwota),
      klasa: majKlasaZnaku(a.kwota)
    });
  });
  // Budżety z Oszczędności pobrane z gotówki w bieżącym okresie (tygodniowe w pn 7:00, miesięczne 1. dnia 7:00)
  [false, true].forEach(function (mies) {
    const suma = majPobrania.filter(function (p) { return p.miesieczny === mies; }).reduce(function (s, p) { return s + p.kwota; }, 0);
    if (suma) fakty.push({ tekst: mies ? "budżety miesiąca, 1. dnia 7:00" : "budżety tygodnia, co pn 7:00", wartosc: majZeZnakiem(-suma), klasa: "minus" });
  });
  majRysujFakty(majEl.fakty, fakty);
}

// Pigułki faktów: [{ tekst, wartosc, klasa: "plus" | "minus" | "" }]
function majRysujFakty(kontener, fakty) {
  kontener.replaceChildren.apply(kontener, fakty.map(function (f) {
    const el = document.createElement("span");
    el.className = "maj-fakt" + (f.klasa ? " maj-fakt-" + f.klasa : "");
    el.append(f.tekst + (f.wartosc ? " " : ""));
    if (f.wartosc) {
      const b = document.createElement("strong");
      b.textContent = f.wartosc;
      el.append(b);
    }
    return el;
  }));
}

function majKlasaZnaku(n) {
  return n < 0 ? "minus" : (n > 0 ? "plus" : "");
}

// Saldo konta. Inwestycje z pozycjami: wartość rynkowa akcji (gdy są ceny), a wpłaty, zysk i zmiana dnia w pigułkach.
function renderMajKafel(konto) {
  const kafel = document.getElementById("maj-konto-" + konto);
  const saldoEl = kafel.querySelector("[data-saldo]");
  const miesiacEl = kafel.querySelector("[data-miesiac]");
  if (majLadowanie && !majRuchy.length) {
    saldoEl.textContent = "…";
    miesiacEl.textContent = "";
    return;
  }
  const wplacone = majSaldo(konto);
  const portfel = konto === "inwestycje" ? majPortfel() : null;
  const rynkowa = !!(portfel && portfel.wyceniona);
  const flip = konto === "side_hustle" ? majFlip : null;
  const saldo = rynkowa ? Math.round(portfel.wartosc * 100) / 100 : Math.round((wplacone + (flip ? flip.w_telefonach + (flip.wolne || 0) : 0)) * 100) / 100;
  saldoEl.style.setProperty("--maj-znaki", finKwota(saldo, true).length);
  majPokazKwote(saldoEl, saldo);
  saldoEl.classList.toggle("maj-minus", saldo < 0);

  const ile = majRuchyKonta(konto).length;
  const miesiac = majWMiesiacu(konto);
  miesiacEl.hidden = rynkowa || (!!flip && !ile);
  miesiacEl.textContent = ile
    ? (miesiac ? majZeZnakiem(miesiac) + " w tym miesiącu" : "Bez zmian w tym miesiącu")
    : (konto === "inwestycje" ? "Dodaj akcje albo wpłatę." : "Jeszcze nic tu nie ma.");

  if (konto === "inwestycje") {
    const faktyEl = document.getElementById("maj-inw-fakty");
    faktyEl.hidden = !rynkowa;
    if (rynkowa) {
      const fakty = [{ tekst: "dziś", wartosc: majZeZnakiem(Math.round(portfel.dzis)), klasa: majKlasaZnaku(Math.round(portfel.dzis)) }];
      if (wplacone > 0) {
        const zysk = saldo - wplacone;
        fakty.push({ tekst: "wpłacone", wartosc: finZl(wplacone) });
        fakty.push({ tekst: "zysk", wartosc: majZeZnakiem(Math.round(zysk)) + " (" + majFormatProc(zysk / wplacone * 100) + ")", klasa: majKlasaZnaku(zysk) });
      }
      majRysujFakty(faktyEl, fakty);
    }
  }

  if (konto === "side_hustle") {
    const faktyEl = document.getElementById("maj-sh-fakty");
    faktyEl.hidden = !flip;
    if (flip) {
      const fakty = [
        { tekst: "w telefonach", wartosc: finZl(flip.w_telefonach) },
        { tekst: "na stanie", wartosc: flip.na_stanie + " " + odmianaLiczby(flip.na_stanie, "telefon", "telefony", "telefonów") }
      ];
      if (flip.wolne !== null) fakty.unshift({ tekst: "wolne środki", wartosc: finZl(flip.wolne), klasa: flip.wolne < 0 ? "minus" : "" });
      if (flip.sprzedane) fakty.push({ tekst: "zysk z flipów", wartosc: majZeZnakiem(flip.zysk), klasa: majKlasaZnaku(flip.zysk) });
      majRysujFakty(faktyEl, fakty);
    }
    renderMajFlipStan();
  }

  // Kwota na przycisku przełączającym, żeby było widać saldo bez rozwijania
  const przelacz = document.querySelector('.maj-przelacz[data-konto="' + konto + '"]');
  let wartosc = przelacz.querySelector(".maj-przelacz-wartosc");
  if (!wartosc) {
    wartosc = document.createElement("span");
    wartosc.className = "maj-przelacz-wartosc";
    przelacz.append(wartosc);
  }
  wartosc.textContent = ile || rynkowa || flip ? finZl(saldo) : "";
}

// Saldo gotówki na koniec każdego dnia, od pierwszego wpisu (albo od początku zakresu) do dziś
function majSeriaGotowki() {
  const ruchy = majRuchyKonta("gotowka");
  if (!ruchy.length) return [];
  const naDzien = {};
  ruchy.forEach(function (r) { naDzien[r.data] = (naDzien[r.data] || 0) + r.kwota; });
  const dni = Object.keys(naDzien).sort();
  const dzis = dzisiaj();
  const poczatek = majZakres ? finPrzesunDni(dzis, -majZakres) : dni[0];
  let saldo = 0;
  dni.forEach(function (d) { if (d < poczatek) saldo += naDzien[d]; });
  const seria = [];
  for (let d = dni[0] > poczatek ? dni[0] : poczatek; d <= dzis; d = finPrzesunDni(d, 1)) {
    saldo += naDzien[d] || 0;
    seria.push({ data: d, saldo: Math.round(saldo * 100) / 100 });
  }
  return seria;
}

// Kwota na osi: "83 tys.", "1,2 mln", mniejsze w całości
function majKrotkaKwota(n) {
  const a = Math.abs(n);
  if (a >= 1e6) return (n / 1e6).toLocaleString("pl-PL", { maximumFractionDigits: 1 }) + " mln";
  if (a >= 1e4) return Math.round(n / 1e3).toLocaleString("pl-PL") + " tys.";
  return Math.round(n).toLocaleString("pl-PL");
}

// Pionowa linia pod kursorem / palcem (crosshair) przy aktywnym punkcie
const majCelownik = {
  id: "majCelownik",
  afterDatasetsDraw: function (chart) {
    const aktywne = chart.tooltip && chart.tooltip.getActiveElements();
    if (!aktywne || !aktywne.length) return;
    const x = aktywne[0].element.x;
    const ctx = chart.ctx;
    ctx.save();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, chart.chartArea.top);
    ctx.lineTo(x, chart.chartArea.bottom);
    ctx.stroke();
    ctx.restore();
  }
};

function renderMajWykres() {
  const sekcja = document.getElementById("maj-wykres");
  const seria = majLadowanie || typeof Chart === "undefined" ? [] : majSeriaGotowki();
  sekcja.hidden = seria.length < 2;
  document.querySelectorAll("#maj-zakres button").forEach(function (b) {
    b.setAttribute("aria-pressed", String(Number(b.dataset.zakres) === majZakres));
  });
  if (sekcja.hidden) return;

  const zmiana = seria[seria.length - 1].saldo - seria[0].saldo;
  const zmianaEl = document.getElementById("maj-wykres-zmiana");
  zmianaEl.textContent = majZeZnakiem(Math.round(zmiana)) + " od " + finDzienMies(finDataZIso(seria[0].data));
  zmianaEl.className = "maj-wykres-zmiana" + (zmiana < 0 ? " maj-minus-tekst" : zmiana > 0 ? " maj-plus" : "");

  const canvas = document.getElementById("maj-wykres-canvas");
  const ostatni = seria[seria.length - 1];
  canvas.setAttribute("aria-label", "Gotówka od " + finDzienMies(finDataZIso(seria[0].data)) + ": " + finZl(seria[0].saldo) +
    ", dziś: " + finZl(ostatni.saldo));
  const etykiety = seria.map(function (p) { return p.data; });
  const wartosci = seria.map(function (p) { return p.saldo; });

  if (majWykres) {
    majWykres.data.labels = etykiety;
    majWykres.data.datasets[0].data = wartosci;
    majWykres.update(MAJ_BEZ_RUCHU ? "none" : undefined);
    return;
  }
  majWykres = new Chart(canvas, {
    type: "line",
    data: {
      labels: etykiety,
      datasets: [{
        data: wartosci,
        borderColor: MAJ_KOLOR_WYKRESU,
        borderWidth: 2,
        tension: 0,
        pointRadius: 0,
        pointHitRadius: 12,
        pointHoverRadius: 5,
        pointHoverBackgroundColor: MAJ_KOLOR_WYKRESU,
        pointHoverBorderColor: "#101217",
        pointHoverBorderWidth: 2,
        fill: "start",
        backgroundColor: function (c) {
          const obszar = c.chart.chartArea;
          if (!obszar) return "transparent";
          const g = c.chart.ctx.createLinearGradient(0, obszar.top, 0, obszar.bottom);
          g.addColorStop(0, "rgba(186, 136, 46, 0.22)");
          g.addColorStop(1, "rgba(186, 136, 46, 0)");
          return g;
        }
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: MAJ_BEZ_RUCHU ? false : { duration: 700, easing: "easeOutQuart" },
      interaction: { mode: "index", intersect: false },
      layout: { padding: { top: 6, right: 4 } },
      scales: {
        x: {
          grid: { display: false },
          border: { display: false },
          ticks: {
            color: "#8E949E",
            font: { size: 11 },
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: 4,
            callback: function (i) { return finDzienMies(finDataZIso(this.getLabelForValue(i))); }
          }
        },
        y: {
          grace: "8%",
          grid: { color: "rgba(255, 255, 255, 0.06)", drawTicks: false },
          border: { display: false },
          ticks: { color: "#8E949E", font: { size: 11 }, padding: 8, maxTicksLimit: 4, callback: majKrotkaKwota }
        }
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          displayColors: false,
          backgroundColor: "rgba(20, 22, 28, 0.94)",
          borderColor: "rgba(255, 255, 255, 0.1)",
          borderWidth: 1,
          padding: 10,
          titleColor: "#8E949E",
          bodyColor: "#F2F3F5",
          bodyFont: { size: 14, weight: "600" },
          callbacks: {
            title: function (el) {
              const d = finDataZIso(el[0].label);
              return finSkrotDnia(el[0].label) + " " + finDzienMies(d);
            },
            label: function (el) { return finZl(el.parsed.y); }
          }
        }
      }
    },
    plugins: [majCelownik]
  });
}

// Pozycje w dwóch grupach (akcje i krypto), każda z sumą i udziałem w portfelu; grupa bez pozycji ukryta
function renderMajAkcje() {
  const grupy = {
    akcje: majPozycje.filter(function (p) { return !majCzyKrypto(p.symbol); }),
    krypto: majPozycje.filter(function (p) { return majCzyKrypto(p.symbol); })
  };
  const wartosc = function (lista) {
    return lista.reduce(function (s, p) { return s + (majWartoscPozycji(p) || 0); }, 0);
  };
  const razem = wartosc(majPozycje);
  Object.keys(grupy).forEach(function (klucz) {
    const pozycje = grupy[klucz];
    const box = document.getElementById("maj-grupa-" + klucz);
    box.hidden = !pozycje.length;
    const w = wartosc(pozycje);
    box.querySelector("[data-grupa-suma]").textContent = w > 0 ? finZl(Math.round(w)) + " zł" : "";
    box.querySelector("[data-grupa-udzial]").textContent = w > 0 && razem > 0 && w < razem ? Math.round(w / razem * 100) + "%" : "";
    renderMajListePozycji(box.querySelector(".maj-akcje-lista"), pozycje);
  });
  renderMajAlokacje();
  renderMajCenyStan();
}

// Lista pozycji jednej grupy: kluczowana po symbolu, największa wartość u góry
function renderMajListePozycji(lista, pozycjeGrupy) {
  const pozycje = pozycjeGrupy.slice().sort(function (a, b) {
    return (majWartoscPozycji(b) || 0) - (majWartoscPozycji(a) || 0) || a.symbol.localeCompare(b.symbol);
  });
  finSynchronizuj(lista, pozycje.map(function (p) { return p.symbol; }), function (symbol) {
    const wiersz = document.createElement("div");
    wiersz.className = "maj-akcja";
    wiersz.innerHTML =
      '<span class="maj-akcja-ticker"></span>' +
      '<span class="maj-akcja-teksty"><span class="maj-akcja-nazwa"></span><span class="maj-akcja-meta"></span></span>' +
      '<span class="maj-akcja-prawa"><span class="maj-akcja-wartosc"></span><span class="maj-akcja-zmiana"></span></span>';
    wiersz.querySelector(".maj-akcja-ticker").textContent = majTicker(symbol);
    const usun = finPrzyciskUsun("Usuń " + majTicker(symbol) + " z akcji");
    usun.addEventListener("click", function () {
      finPotwierdzKlik(usun, function () {
        usun.disabled = true;
        majUsunPozycje(symbol).finally(function () { usun.disabled = false; });
      });
    });
    wiersz.append(usun);
    return wiersz;
  }, function (wiersz, symbol, i, nowy) {
    const p = pozycje[i];
    const c = majCeny[symbol];
    const w = majWartoscPozycji(p);
    const krypto = majCzyKrypto(symbol);
    const ilosc = p.ilosc.toLocaleString("pl-PL", { maximumFractionDigits: 6 }) + (krypto ? " " + majTicker(symbol) : " szt.");
    // Yahoo nazywa krypto "Bitcoin USD"
    const nazwa = c && c.nazwa ? (krypto ? c.nazwa.replace(/ USD$/, "") : c.nazwa) : null;
    wiersz.querySelector(".maj-akcja-nazwa").textContent = nazwa || (krypto ? "Krypto" : symbol.endsWith(".WA") ? "GPW" : "USA");
    wiersz.querySelector(".maj-akcja-meta").textContent = c ? ilosc + " × " + majFormatCeny(c.cena, c.waluta) : ilosc;
    wiersz.style.setProperty("--spolka", majKolorSpolki(symbol));
    wiersz.querySelector(".maj-akcja-wartosc").textContent = w === null ? "–" : finZl(Math.round(w * 100) / 100);
    const zmianaEl = wiersz.querySelector(".maj-akcja-zmiana");
    const zm = c && typeof c.zmiana_proc === "number" ? Number(c.zmiana_proc) : null;
    zmianaEl.textContent = zm === null ? "" : majFormatProc(zm);
    zmianaEl.className = "maj-akcja-zmiana" + (zm > 0 ? " maj-plus" : zm < 0 ? " maj-minus-tekst" : "");
    if (nowy && majNowaPozycja === symbol) {
      finAnimujRaz(wiersz, "maj-wjazd");
      majNowaPozycja = null;
    }
  });
}

// Podział portfela: pierścień z kawałkami (udział w wartości, 2 px przerwy), na środku największa albo wybrana pozycja,
// legenda z tickerem, kwotą i procentem. Pozycje bez koloru (od 7. wg kolejności dodania) łączone w "Inne".
const MAJ_ALOK_R = 50;
const MAJ_ALOK_OBWOD = 2 * Math.PI * MAJ_ALOK_R;
let majAlokWybor = null;          // nazwa wyróżnionej pozycji albo null

function renderMajAlokacje() {
  const box = document.getElementById("maj-alokacja");
  const czesci = [];
  let inne = 0;
  majPozycje.forEach(function (p) {
    const w = majWartoscPozycji(p);
    if (!w) return;
    const kolor = majKolorSpolki(p.symbol);
    if (kolor === MAJ_KOLOR_INNE) inne += w;
    else czesci.push({ nazwa: majTicker(p.symbol), wartosc: w, kolor: kolor });
  });
  czesci.sort(function (a, b) { return b.wartosc - a.wartosc; });
  if (inne) czesci.push({ nazwa: "Inne", wartosc: inne, kolor: MAJ_KOLOR_INNE });
  const suma = czesci.reduce(function (s, c) { return s + c.wartosc; }, 0);
  box.hidden = czesci.length < 2;
  if (box.hidden) return;

  if (!czesci.some(function (c) { return c.nazwa === majAlokWybor; })) majAlokWybor = null;
  const svg = document.getElementById("maj-alokacja-pierscien");
  const legenda = document.getElementById("maj-alokacja-legenda");
  const proc = function (c) { return c.wartosc / suma * 100; };
  const procTekst = function (c) {
    const p = proc(c);
    return (p < 1 ? "<1" : Math.round(p)) + "%";
  };
  svg.setAttribute("aria-label", "Podział portfela: " + czesci.map(function (c) { return c.nazwa + " " + procTekst(c); }).join(", "));

  // Kawałki jako łuki jednego okręgu (dasharray), start na górze; przerwa 2 px, ale kawałek ma co najmniej 1 px
  const NS = "http://www.w3.org/2000/svg";
  const tor = document.createElementNS(NS, "circle");
  tor.setAttribute("class", "maj-alok-tor");
  tor.setAttribute("cx", 60); tor.setAttribute("cy", 60); tor.setAttribute("r", MAJ_ALOK_R);
  const elementy = [tor];
  let start = 0;
  czesci.forEach(function (c) {
    const dl = c.wartosc / suma * MAJ_ALOK_OBWOD;
    const luk = Math.max(1, dl - 2);
    [["maj-alok-luk", luk], ["maj-alok-traf", dl]].forEach(function (rodzaj) {
      const k = document.createElementNS(NS, "circle");
      k.setAttribute("class", rodzaj[0]);
      k.setAttribute("cx", 60); k.setAttribute("cy", 60); k.setAttribute("r", MAJ_ALOK_R);
      k.setAttribute("stroke-dasharray", rodzaj[1] + " " + MAJ_ALOK_OBWOD);
      k.setAttribute("stroke-dashoffset", -start);
      k.dataset.nazwa = c.nazwa;
      if (rodzaj[0] === "maj-alok-luk") {
        k.style.stroke = c.kolor;
        k.classList.toggle("maj-alok-przygaszony", !!majAlokWybor && majAlokWybor !== c.nazwa);
        k.classList.toggle("maj-alok-wybrany", majAlokWybor === c.nazwa);
      } else {
        const tytul = document.createElementNS(NS, "title");
        tytul.textContent = c.nazwa + ": " + finZl(Math.round(c.wartosc)) + " zł (" + procTekst(c) + ")";
        k.append(tytul);
      }
      elementy.push(k);
    });
    start += dl;
  });
  svg.replaceChildren.apply(svg, elementy);

  const naSrodku = czesci.find(function (c) { return c.nazwa === majAlokWybor; }) || czesci[0];
  document.getElementById("maj-alok-proc").textContent = procTekst(naSrodku);
  document.getElementById("maj-alok-nazwa").textContent = majAlokWybor ? naSrodku.nazwa + " · " + finZl(Math.round(naSrodku.wartosc)) + " zł" : naSrodku.nazwa;

  legenda.replaceChildren.apply(legenda, czesci.map(function (c) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "maj-alok-wiersz" + (majAlokWybor && majAlokWybor !== c.nazwa ? " maj-alok-przygaszony" : "");
    btn.dataset.nazwa = c.nazwa;
    btn.setAttribute("aria-pressed", String(majAlokWybor === c.nazwa));
    btn.style.setProperty("--spolka", c.kolor);
    btn.innerHTML = '<span class="maj-alok-kropka"></span><span class="maj-alok-ticker"></span>' +
      '<span class="maj-alok-kwota"></span><strong class="maj-alok-ile"></strong>';
    btn.querySelector(".maj-alok-ticker").textContent = c.nazwa;
    btn.querySelector(".maj-alok-kwota").textContent = finZl(Math.round(c.wartosc)) + " zł";
    btn.querySelector(".maj-alok-ile").textContent = procTekst(c);
    li.append(btn);
    return li;
  }));
}

// Stuknięcie w kawałek pierścienia albo wiersz legendy: wyróżnia pozycję, drugie stuknięcie wraca do całości
document.getElementById("maj-alokacja").addEventListener("click", function (e) {
  const el = e.target.closest("[data-nazwa]");
  if (!el) return;
  majAlokWybor = majAlokWybor === el.dataset.nazwa ? null : el.dataset.nazwa;
  renderMajAlokacje();
});

// Stan cen pod nagłówkiem "Akcje": godzina ostatniego pobrania, ładowanie albo błąd; stuknięcie odświeża
function renderMajCenyStan() {
  const btn = document.getElementById("maj-ceny-odswiez");
  btn.hidden = !majPozycje.length;
  btn.disabled = majCenyStan === "laduje";
  btn.classList.toggle("maj-ceny-blad", majCenyStan === "blad");
  if (majCenyStan === "laduje") {
    btn.textContent = "Pobieram ceny…";
    return;
  }
  if (majCenyStan === "blad") {
    btn.textContent = "Nie udało się pobrać cen · Ponów";
    return;
  }
  const czasy = majPozycje.map(function (p) { return majCeny[p.symbol] && majCeny[p.symbol].pobrano; }).filter(Boolean).sort();
  const najstarszy = czasy.length ? new Date(czasy[0]) : null;
  btn.textContent = najstarszy
    ? "Ceny z " + najstarszy.toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }) + " · Odśwież"
    : "Odśwież ceny";
}

// Lista ruchów konta: kluczowana po id, najnowsze u góry, "Pokaż więcej" dokłada kolejną stronę
function renderMajListe(konto) {
  const kontener = konto === "gotowka" ? document.getElementById("maj-historia") : document.getElementById("maj-konto-" + konto);
  const lista = kontener.querySelector("[data-lista]");
  const wiecej = kontener.querySelector("[data-wiecej]");
  const ruchy = majRuchyKonta(konto);
  const widoczne = ruchy.slice(0, majPokazane[konto]);
  wiecej.hidden = ruchy.length <= widoczne.length;

  if (konto === "gotowka") {
    majEl.historiaLicznik.textContent = majLadowanie || !ruchy.length ? "" : ruchy.length + " " + odmianaLiczby(ruchy.length, "wpis", "wpisy", "wpisów");
    let pusto = kontener.querySelector(".maj-pusto");
    if (!majLadowanie && !ruchy.length) {
      if (!pusto) {
        pusto = document.createElement("p");
        pusto.className = "maj-pusto";
        pusto.textContent = "Tu pojawi się każda dodana i odjęta kwota.";
        kontener.prepend(pusto);
      }
    } else if (pusto) pusto.remove();
  }

  finSynchronizuj(lista, widoczne.map(function (r) { return String(r.id); }), function (k) {
    const r = majRuchy.find(function (x) { return String(x.id) === k; });
    const wiersz = document.createElement("div");
    wiersz.className = "maj-ruch" + (r.kwota < 0 ? " maj-ruch-minus" : "");
    const znak = document.createElement("span");
    znak.className = "maj-ruch-znak";
    znak.setAttribute("aria-hidden", "true");
    znak.innerHTML = r.kwota < 0
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 12h12"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 6v12M6 12h12"/></svg>';
    const teksty = document.createElement("span");
    teksty.className = "maj-ruch-teksty";
    const opis = document.createElement("span");
    opis.className = "maj-ruch-opis";
    opis.textContent = r.opis || (r.kwota < 0 ? "Odjęte" : "Dodane");
    const meta = document.createElement("span");
    meta.className = "maj-ruch-meta";
    meta.textContent = (r.data === dzisiaj() ? "dziś" : finSkrotDnia(r.data) + " " + finDzienMies(finDataZIso(r.data))) +
      (r.automat_id || r.budzet_pobranie_id ? " · automatycznie" : "");
    teksty.append(opis, meta);
    const kwota = document.createElement("span");
    kwota.className = "maj-ruch-kwota";
    kwota.textContent = (r.kwota < 0 ? "−" : "+") + finKwota(Math.abs(r.kwota));
    const usun = finPrzyciskUsun("Usuń wpis: " + (r.opis || MAJ_KONTA[konto].nazwa) + ", " + finZl(r.kwota));
    usun.addEventListener("click", function () {
      finPotwierdzKlik(usun, function () {
        usun.disabled = true;
        majUsun(r).finally(function () { usun.disabled = false; });
      });
    });
    wiersz.append(znak, teksty, kwota, usun);
    return wiersz;
  }, function (wiersz, k, i, nowy) {
    if (nowy && majNowyId === widoczne[i].id) {
      finAnimujRaz(wiersz, "maj-wjazd");
      majNowyId = null;
    }
  });
}

// ----- Okno dodawania -----
function majOtworzOkno(konto) {
  if (!majDostep) return;
  majOknoKonto = konto;
  majUstawKierunek(1);
  majEl.oknoTytul.textContent = MAJ_KONTA[konto].dodaj;
  majEl.oknoOpis.textContent = MAJ_KONTA[konto].opis;
  majEl.kwota.value = "";
  majEl.opis.value = "";
  majEl.data.value = dzisiaj();
  majEl.data.max = dzisiaj();
  majRenderZapisz();
  majEl.okno.showModal();
  majEl.kwota.focus();
}

function majUstawKierunek(k) {
  majKierunek = k;
  majEl.kierunek.querySelectorAll("button").forEach(function (b) {
    b.setAttribute("aria-pressed", String(Number(b.dataset.kierunek) === k));
  });
  majEl.okno.classList.toggle("maj-okno-minus", k < 0);
  majRenderZapisz();
}

function majRenderZapisz() {
  const kwota = finParsujKwote(majEl.kwota.value);
  majEl.zapisz.disabled = majZapisTrwa || !kwota;
  majEl.zapisz.textContent = majZapisTrwa ? "Zapisuję…" : (kwota ? (majKierunek < 0 ? "Odejmij " : "Dodaj ") + finZl(kwota) : "Wpisz kwotę");
}

async function majZapisz() {
  const kwota = finParsujKwote(majEl.kwota.value);
  if (majZapisTrwa || !kwota) return;
  const data = majEl.data.value && majEl.data.value <= dzisiaj() ? majEl.data.value : dzisiaj();
  const wiersz = { konto: majOknoKonto, data: data, kwota: majKierunek * kwota, opis: majEl.opis.value.trim() || null };
  majZapisTrwa = true;
  majRenderZapisz();
  const { data: zapisany, error } = await db.from("majatek_ruchy").insert(wiersz).select("id, konto, data, kwota, opis").single();
  majZapisTrwa = false;
  majRenderZapisz();
  if (error) {
    console.error(error);
    pokazToast("Nie udało się zapisać kwoty.", "blad");
    return;
  }
  majRuchy.push(Object.assign({}, zapisany, { kwota: Number(zapisany.kwota) }));
  majSortuj();
  majNowyId = zapisany.id;
  majEl.okno.close();
  if (majOknoKonto !== "gotowka") majUstawOtwarte(majOknoKonto, true);
  renderMajatek();
  pokazToast((wiersz.kwota < 0 ? "Odjęto " : "Dodano ") + finZl(Math.abs(wiersz.kwota)) + " – " + MAJ_KONTA[majOknoKonto].nazwa.toLowerCase() + ".", "sukces");
}

async function majUsun(r) {
  const { error } = await db.from("majatek_ruchy").delete().eq("id", r.id).eq("user_id", finUid());
  if (error) {
    console.error(error);
    pokazToast("Nie udało się usunąć wpisu.", "blad");
    return;
  }
  majRuchy = majRuchy.filter(function (x) { return x.id !== r.id; });
  renderMajatek();
  pokazToast("Usunięto wpis.", "sukces");
}

// ----- Akcje: dodanie (albo zmiana liczby sztuk) i usunięcie -----
// Symbol sprawdzany w ceny-akcji przed zapisem: nieznany ticker nie trafia do bazy
const MAJ_RYNKI = {
  us: { sufiks: "", przyklad: "AAPL", nieznany: " w USA. Spółka z GPW? Wybierz GPW." },
  pl: { sufiks: ".WA", przyklad: "CDR", nieznany: " na GPW." },
  krypto: { przyklad: "BTC", nieznany: " w CoinGecko." }
};

// Krypto: monety z CoinGecko wg kapitalizacji; null przy błędzie
async function majSzukajKrypto(fraza) {
  const { data, error } = await db.functions.invoke("ceny-akcji", { body: { szukaj_krypto: fraza } });
  if (error || !data || data.error) {
    console.error(error || data);
    return null;
  }
  return data.monety || [];
}

function majPokazPodpowiedzi(monety) {
  majKryptoPodpowiedzi = monety;
  const lista = document.getElementById("maj-krypto-podpowiedzi");
  lista.innerHTML = "";
  monety.forEach(function (m, i) {
    const li = document.createElement("li");
    li.innerHTML = '<button type="button" class="maj-krypto-podp" role="option"><span class="maj-krypto-podp-ticker"></span>' +
      '<span class="maj-krypto-podp-nazwa"></span><span class="maj-krypto-podp-ranga"></span></button>';
    li.querySelector(".maj-krypto-podp").dataset.i = i;
    li.querySelector(".maj-krypto-podp-ticker").textContent = m.symbol;
    li.querySelector(".maj-krypto-podp-nazwa").textContent = m.nazwa;
    li.querySelector(".maj-krypto-podp-ranga").textContent = m.ranga ? "#" + m.ranga : "";
    lista.append(li);
  });
  lista.hidden = !monety.length;
}

function majWybierzKrypto(m) {
  majKryptoWybor = m;
  majKryptoSzukanie++;
  document.getElementById("maj-akcje-ticker").value = m.nazwa + " (" + m.symbol + ")";
  majPokazPodpowiedzi([]);
  document.getElementById("maj-akcje-ilosc").focus();
}

// Bez wyboru z listy: moneta o dokładnie tym tickerze, inaczej pierwsza (największa kapitalizacja)
async function majMonetaZPola(tekst) {
  if (majKryptoWybor) return majKryptoWybor;
  const monety = await majSzukajKrypto(tekst);
  if (!monety) return null;
  const t = tekst.toUpperCase();
  return monety.find(function (m) { return m.symbol === t; }) || monety[0] || false;
}

async function majDodajPozycje() {
  const poleTicker = document.getElementById("maj-akcje-ticker");
  const poleIlosc = document.getElementById("maj-akcje-ilosc");
  const krypto = majRynek === "krypto";
  const tekst = poleTicker.value.trim();
  let ticker = tekst.toUpperCase().replace(/\.WA$/, "");
  const ilosc = majParsujIlosc(poleIlosc.value);
  if (majAkcjeZapisTrwa) return;
  if (krypto ? tekst.length < 2 : !/^[A-Z0-9.\-]{1,12}$/.test(ticker)) {
    pokazToast((krypto ? "Wpisz nazwę albo ticker monety, np. " : "Wpisz ticker, np. ") + MAJ_RYNKI[majRynek].przyklad + ".", "blad");
    poleTicker.focus();
    return;
  }
  if (ilosc === null) {
    pokazToast(krypto ? "Podaj ilość większą od zera." : "Podaj liczbę sztuk większą od zera.", "blad");
    poleIlosc.focus();
    return;
  }
  majAkcjeZapisTrwa = true;
  majRenderAkcjeForm();
  let symbol = ticker + (krypto ? "" : MAJ_RYNKI[majRynek].sufiks);
  if (krypto) {
    const m = await majMonetaZPola(tekst);
    if (!m) {
      majAkcjeZapisTrwa = false;
      majRenderAkcjeForm();
      pokazToast(m === false ? "Nie znaleziono " + tekst + MAJ_RYNKI.krypto.nieznany : "Nie udało się wyszukać monety. Spróbuj za chwilę.", "blad");
      return;
    }
    symbol = "CG:" + m.id + ":" + m.symbol;
    ticker = m.symbol;
  }
  const ceny = await majPobierzCeny([symbol]);
  if (!ceny || !ceny.ceny || !ceny.ceny[symbol]) {
    majAkcjeZapisTrwa = false;
    majRenderAkcjeForm();
    pokazToast(ceny
      ? "Nie znaleziono " + ticker + MAJ_RYNKI[majRynek].nieznany
      : "Nie udało się sprawdzić tickera. Spróbuj za chwilę.", "blad");
    return;
  }
  const { data, error } = await db.from("inwestycje_pozycje")
    .upsert({ symbol: symbol, ilosc: ilosc }, { onConflict: "user_id,symbol" })
    .select("id, symbol, ilosc").single();
  majAkcjeZapisTrwa = false;
  majRenderAkcjeForm();
  if (error) {
    console.error(error);
    pokazToast("Nie udało się zapisać akcji.", "blad");
    return;
  }
  const byla = majPozycje.some(function (p) { return p.symbol === symbol; });
  majPozycje = majPozycje.filter(function (p) { return p.symbol !== symbol; })
    .concat([Object.assign({}, data, { ilosc: Number(data.ilosc) })]);
  if (!byla) majNowaPozycja = symbol;
  if (majCenyStan !== "laduje") majCenyStan = "ok";
  poleTicker.value = "";
  poleIlosc.value = "";
  majKryptoWybor = null;
  majPokazPodpowiedzi([]);
  renderMajKafel("inwestycje");
  renderMajAkcje();
  pokazToast((byla ? "Zmieniono liczbę sztuk " : "Dodano ") + ticker + ".", "sukces");
}

async function majUsunPozycje(symbol) {
  const { error } = await db.from("inwestycje_pozycje").delete().eq("symbol", symbol).eq("user_id", finUid());
  if (error) {
    console.error(error);
    pokazToast("Nie udało się usunąć akcji.", "blad");
    return;
  }
  majPozycje = majPozycje.filter(function (p) { return p.symbol !== symbol; });
  renderMajKafel("inwestycje");
  renderMajAkcje();
  pokazToast("Usunięto " + majTicker(symbol) + ".", "sukces");
}

function majRenderAkcjeForm() {
  const btn = document.getElementById("maj-akcje-dodaj");
  btn.disabled = majAkcjeZapisTrwa;
  btn.textContent = majAkcjeZapisTrwa ? "Sprawdzam…" : "Dodaj";
  document.querySelectorAll("#maj-rynek button").forEach(function (b) {
    b.setAttribute("aria-pressed", String(b.dataset.rynek === majRynek));
  });
  document.getElementById("maj-akcje-ticker").placeholder = (majRynek === "krypto" ? "Moneta, np. " : "Ticker, np. ") + MAJ_RYNKI[majRynek].przyklad;
  document.getElementById("maj-akcje-ilosc").placeholder = majRynek === "krypto" ? "Ilość" : "Sztuk";
}

// Ceny odświeżane co 5 min, tylko gdy ekran Majątek jest otwarty i apka widoczna
function majCzyWidoczny() {
  return !document.hidden && document.getElementById("widok-majatek").classList.contains("aktywny");
}

// ----- Osobne konta: rozwijane przyciskami, wybór zapamiętany na urządzeniu -----
function majUstawOtwarte(konto, otwarte) {
  document.getElementById("maj-konto-" + konto).hidden = !otwarte;
  document.querySelector('.maj-przelacz[data-konto="' + konto + '"]').setAttribute("aria-expanded", String(otwarte));
  try {
    const zapis = JSON.parse(localStorage.getItem(MAJ_KLUCZ_OTWARTE) || "{}");
    zapis[konto] = otwarte;
    localStorage.setItem(MAJ_KLUCZ_OTWARTE, JSON.stringify(zapis));
  } catch (e) {}
}

// ----- Budowa stałych elementów -----
(function majZbudujStale() {
  document.getElementById("maj-gwiazdy-tla").innerHTML = DZIS_PYL.slice(4, 16).map(function (d) {
    return '<circle class="dzis-pyl" cx="' + d.x + '" cy="' + d.y + '" r="' + d.r + '" style="animation-delay:' + d.opoznienie + 's"/>';
  }).join("");
  let zapis = {};
  try { zapis = JSON.parse(localStorage.getItem(MAJ_KLUCZ_OTWARTE) || "{}") || {}; } catch (e) {}
  ["inwestycje", "side_hustle"].forEach(function (konto) {
    document.getElementById("maj-konto-" + konto).hidden = !zapis[konto];
    document.querySelector('.maj-przelacz[data-konto="' + konto + '"]').setAttribute("aria-expanded", String(!!zapis[konto]));
  });
})();

// ----- Zdarzenia -----
navMajatek.addEventListener("click", function () {
  majWejscie();
  majAnimujWejscie();
});

document.querySelectorAll("#widok-majatek [data-dodaj-konto]").forEach(function (btn) {
  btn.addEventListener("click", function () { majOtworzOkno(btn.dataset.dodajKonto); });
});

document.querySelectorAll("#widok-majatek .maj-przelacz").forEach(function (btn) {
  btn.addEventListener("click", function () {
    majUstawOtwarte(btn.dataset.konto, btn.getAttribute("aria-expanded") !== "true");
  });
});

document.querySelectorAll("#widok-majatek [data-wiecej]").forEach(function (btn) {
  btn.addEventListener("click", function () {
    const konto = btn.closest("[data-konto]").dataset.konto;
    majPokazane[konto] += MAJ_NA_STRONIE[konto];
    renderMajListe(konto);
  });
});

majEl.kierunek.addEventListener("click", function (e) {
  const btn = e.target.closest("button[data-kierunek]");
  if (btn) majUstawKierunek(Number(btn.dataset.kierunek));
});

// Pole kwoty: tylko cyfry i jeden przecinek, maks. 2 miejsca po przecinku (jak w Oszczędnościach)
majEl.kwota.addEventListener("input", function () {
  const surowe = majEl.kwota.value;
  let t = surowe.replace(/\./g, ",").replace(/[^0-9,]/g, "");
  const i = t.indexOf(",");
  if (i >= 0) t = t.slice(0, i + 1) + t.slice(i + 1).replace(/,/g, "").slice(0, 2);
  if (t !== surowe) majEl.kwota.value = t;
  majRenderZapisz();
});

document.getElementById("maj-form").addEventListener("submit", function (e) {
  e.preventDefault();
  majZapisz();
});
document.getElementById("maj-anuluj").addEventListener("click", function () { majEl.okno.close(); });
// Stuknięcie w tło poza oknem zamyka je
majEl.okno.addEventListener("click", function (e) {
  if (e.target === majEl.okno) majEl.okno.close();
});

document.getElementById("maj-zakres").addEventListener("click", function (e) {
  const btn = e.target.closest("button[data-zakres]");
  if (!btn) return;
  majZakres = Number(btn.dataset.zakres);
  renderMajWykres();
});

// ----- Akcje -----
document.getElementById("maj-rynek").addEventListener("click", function (e) {
  const btn = e.target.closest("button[data-rynek]");
  if (!btn) return;
  if (majRynek === btn.dataset.rynek) return;
  majRynek = btn.dataset.rynek;
  majKryptoWybor = null;
  majKryptoSzukanie++;
  majPokazPodpowiedzi([]);
  document.getElementById("maj-akcje-ticker").value = "";
  majRenderAkcjeForm();
});
document.getElementById("maj-akcje-form").addEventListener("submit", function (e) {
  e.preventDefault();
  majDodajPozycje();
});
document.getElementById("maj-akcje-ticker").addEventListener("input", function () {
  const pole = this;
  if (majRynek !== "krypto") {
    const t = pole.value.toUpperCase().replace(/[^A-Z0-9.\-]/g, "");
    if (t !== pole.value) pole.value = t;
    return;
  }
  // Krypto: podpowiedzi z CoinGecko po chwili bez pisania
  majKryptoWybor = null;
  clearTimeout(majKryptoTimer);
  const fraza = pole.value.trim();
  const nr = ++majKryptoSzukanie;
  if (fraza.length < 2) { majPokazPodpowiedzi([]); return; }
  majKryptoTimer = setTimeout(function () {
    majSzukajKrypto(fraza).then(function (monety) {
      if (nr === majKryptoSzukanie && monety) majPokazPodpowiedzi(monety);
    });
  }, 350);
});
document.getElementById("maj-krypto-podpowiedzi").addEventListener("click", function (e) {
  const btn = e.target.closest(".maj-krypto-podp");
  if (btn) majWybierzKrypto(majKryptoPodpowiedzi[Number(btn.dataset.i)]);
});
document.getElementById("maj-ceny-odswiez").addEventListener("click", majOdswiezCeny);
document.getElementById("maj-flip-odswiez").addEventListener("click", majOdswiezFlipy);
setInterval(function () { if (majCzyWidoczny()) { majOdswiezCeny(); majOdswiezFlipy(); } }, MAJ_ODSWIEZANIE_MS);
// Powrót do apki albo wejście na ekran po dłuższej przerwie: od razu świeże ceny
function majOdswiezJesliStare() {
  if (!majWczytane || !majCzyWidoczny()) return;
  const czasy = majPozycje.map(function (p) { return majCeny[p.symbol] && majCeny[p.symbol].pobrano; });
  const stare = czasy.some(function (c) { return !c || Date.now() - new Date(c).getTime() > MAJ_ODSWIEZANIE_MS; });
  if (stare) majOdswiezCeny();
  if (!majFlip || Date.now() - majFlip.pobrano > MAJ_ODSWIEZANIE_MS) majOdswiezFlipy();
}
document.addEventListener("visibilitychange", majOdswiezJesliStare);
document.addEventListener("visibilitychange", function () { if (!document.hidden) majSprawdzAutomaty(); });
navMajatek.addEventListener("click", function () { setTimeout(majOdswiezJesliStare, 200); });

// Przechył 3D kafli kont za kursorem z odblaskiem (tylko mysz, jak flip-hub; bez trybu ograniczonego ruchu)
if (!MAJ_BEZ_RUCHU && window.matchMedia("(hover: hover)").matches) {
  const widokMaj = document.getElementById("widok-majatek");
  widokMaj.addEventListener("pointermove", function (e) {
    const kafel = e.target.closest(".maj-kafel");
    if (!kafel || e.pointerType !== "mouse") return;
    const r = kafel.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    kafel.style.transition = "transform 120ms ease-out";
    kafel.style.transform = "perspective(900px) translateY(-4px) rotateX(" + ((0.5 - y) * 5).toFixed(2) + "deg) rotateY(" + ((x - 0.5) * 6).toFixed(2) + "deg)";
    kafel.style.setProperty("--gx", (x * 100).toFixed(1) + "%");
    kafel.style.setProperty("--gy", (y * 100).toFixed(1) + "%");
  });
  widokMaj.addEventListener("pointerout", function (e) {
    const kafel = e.target.closest(".maj-kafel");
    if (!kafel || kafel.contains(e.relatedTarget)) return;
    kafel.style.transition = "";
    kafel.style.transform = "";
    kafel.style.removeProperty("--gx");
    kafel.style.removeProperty("--gy");
  });
}

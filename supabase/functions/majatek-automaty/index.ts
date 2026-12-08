// Supabase Edge Function: majatek-automaty
// Verify JWT: WYŁĄCZONE - wywoływana co godzinę przez Supabase Cron, nie przez zalogowanego użytkownika.
// Wykonuje stałe ruchy z tabeli majatek_automaty (np. co poniedziałek o 7:00 −200 zł z gotówki na jedzenie):
// dopisuje wiersz do majatek_ruchy i wysyła push. Każda reguła wykonuje się raz na tydzień (kolumna ostatnio),
// a opuszczone wywołanie nadrabia przy następnym, więc usunięcie wpisu w apce nie dodaje go ponownie.
// Reguła z kategoria_wydatkow to budżet: przy wykonaniu rozlicza poprzedni tydzień – niewydana reszta wraca na konto
// („Zostało z: …”), a wydatki ponad budżet są z niego odejmowane („Ponad: …”).
// Budżety z Oszczędności (tabela budzety): każdy budżet kategorii odejmuje się od gotówki – tygodniowy w poniedziałek
// o 7:00 (od START_TYG), miesięczny (budzety.miesieczny albo okres na cały miesiąc) 1. dnia miesiąca o 7:00 (od START_MIES).
// Każde pobranie to wiersz budzety_pobrania (unikalny user/kategoria/początek okresu, więc nie ma podwójnych pobrań).
// Po końcu okresu pobranie jest rozliczane: reszta wraca („Zostało z: …”), nadwyżka wydatków jest odejmowana („Ponad: …”),
// więc w sumie z gotówki schodzą dokładnie wydatki kategorii.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const json = (dane: unknown, status = 200) =>
  new Response(JSON.stringify(dane), { status, headers: { "Content-Type": "application/json" } });

// Dzisiejsza data, dzień tygodnia (ISO, 1 = pn) i godzina w Warszawie
function terazWarszawa() {
  const czesci = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false
    }).formatToParts(new Date()).map((c) => [c.type, c.value])
  );
  const data = new Date(Date.UTC(Number(czesci.year), Number(czesci.month) - 1, Number(czesci.day)));
  return { data, dzien: data.getUTCDay() || 7, godzina: Number(czesci.hour) % 24 };
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

// Ostatni dzień reguły, którego godzina już minęła
function ostatniTermin(dzien: number, godzina: number) {
  const t = terazWarszawa();
  let wstecz = (t.dzien - dzien + 7) % 7;
  if (wstecz === 0 && t.godzina < godzina) wstecz = 7;
  return iso(new Date(t.data.getTime() - wstecz * 86400000));
}

const START_TYG = "2026-12-14";
const START_MIES = "2027-01-01";
const GODZINA_BUDZETOW = 7;
const dodajDni = (d: string, n: number) => iso(new Date(Date.parse(d) + n * 86400000));
const koniecMiesiaca = (d: string) => {
  const x = new Date(Date.parse(d));
  return iso(new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)));
};

const zl = (n: number) => Math.abs(n).toLocaleString("pl-PL", { maximumFractionDigits: 2 }) + " zł";
const KONTA: Record<string, string> = { gotowka: "gotówki", inwestycje: "inwestycji", side_hustle: "side hustle" };

Deno.serve(async () => {
  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: automaty, error } = await supabase.from("majatek_automaty").select("*").eq("aktywny", true);
    if (error) throw error;

    const wykonane = [];
    for (const a of automaty || []) {
      const termin = ostatniTermin(a.dzien_tygodnia, a.godzina);
      if (termin < a.od_daty || (a.ostatnio && a.ostatnio >= termin)) continue;

      // Zajęcie terminu warunkową aktualizacją: dwa równoległe wywołania nie dodadzą wpisu dwa razy
      const { data: zajete } = await supabase.from("majatek_automaty")
        .update({ ostatnio: termin })
        .eq("id", a.id)
        .or(`ostatnio.is.null,ostatnio.lt.${termin}`)
        .select("id");
      if (!zajete || !zajete.length) continue;

      // Budżet z kategorią wydatków: rozliczenie poprzedniego tygodnia, o ile wtedy też był pobrany
      const ruchy = [];
      let rozliczenie = "";
      const poprzedni = iso(new Date(Date.parse(termin) - 7 * 86400000));
      if (a.kategoria_wydatkow && a.kwota < 0 && a.ostatnio === poprzedni) {
        const koniec = iso(new Date(Date.parse(termin) - 86400000));
        const { data: wydatki, error: bladW } = await supabase.from("wydatki").select("kwota")
          .eq("user_id", a.user_id).eq("kategoria", a.kategoria_wydatkow).gte("data", poprzedni).lte("data", koniec);
        if (bladW) {
          await supabase.from("majatek_automaty").update({ ostatnio: a.ostatnio }).eq("id", a.id);
          throw bladW;
        }
        const wydano = (wydatki || []).reduce((s: number, w: { kwota: number }) => s + Number(w.kwota), 0);
        const reszta = Math.round((-a.kwota - wydano) * 100) / 100;
        if (reszta !== 0) {
          const nazwa = a.opis.charAt(0).toLowerCase() + a.opis.slice(1);
          ruchy.push({
            user_id: a.user_id, konto: a.konto, data: koniec, kwota: reszta, automat_id: a.id,
            opis: (reszta > 0 ? "Zostało z: " : "Ponad: ") + nazwa
          });
          rozliczenie = reszta > 0
            ? " Z zeszłego tygodnia zostało " + zl(reszta) + " – wróciło do " + KONTA[a.konto] + "."
            : " W zeszłym tygodniu wydatki przekroczyły budżet o " + zl(reszta) + " – odjęte z " + KONTA[a.konto] + ".";
        }
      }
      ruchy.push({ user_id: a.user_id, konto: a.konto, data: termin, kwota: a.kwota, opis: a.opis, automat_id: a.id });

      const { error: blad } = await supabase.from("majatek_ruchy").insert(ruchy);
      if (blad) {
        await supabase.from("majatek_automaty").update({ ostatnio: a.ostatnio }).eq("id", a.id);
        throw blad;
      }
      wykonane.push(a.id);
      await wyslijPush(supabase, a.user_id, {
        title: a.opis,
        tag: "majatek-automat-" + a.id,
        body: (a.kwota < 0 ? "Odjęto " : "Dodano ") + zl(a.kwota) + (a.kwota < 0 ? " z " : " do ") + KONTA[a.konto] +
          " na ten tydzień." + rozliczenie
      });
    }
    const budzety = await budzetyZOszczednosci(supabase);
    return json({ wykonane, budzety });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});

type Pobranie = { id: number; user_id: string; kategoria: string; okres_od: string; okres_do: string; kwota: number; miesieczny: boolean };

// deno-lint-ignore no-explicit-any
async function budzetyZOszczednosci(supabase: any) {
  const t = terazWarszawa();
  // Przed 7:00 dzień budżetów jeszcze się nie zaczął
  const dzis = iso(new Date(t.data.getTime() - (t.godzina < GODZINA_BUDZETOW ? 86400000 : 0)));
  const dzienTyg = new Date(Date.parse(dzis)).getUTCDay() || 7;
  const poniedzialek = dodajDni(dzis, 1 - dzienTyg);
  const poczMies = dzis.slice(0, 8) + "01";
  const raport: Record<string, { pobrane: { kategoria: string; kwota: number; miesieczny: boolean }[]; reszta: number }> = {};
  const wpis = (uid: string) => (raport[uid] ||= { pobrane: [], reszta: 0 });

  // 1. Rozliczenie zakończonych okresów
  const { data: doRozliczenia, error: bladR } = await supabase.from("budzety_pobrania").select("*")
    .eq("rozliczone", false).lt("okres_do", dzis);
  if (bladR) throw bladR;
  for (const p of (doRozliczenia || []) as Pobranie[]) {
    const { data: zajete } = await supabase.from("budzety_pobrania").update({ rozliczone: true })
      .eq("id", p.id).eq("rozliczone", false).select("id");
    if (!zajete || !zajete.length) continue;
    try {
      const { data: wydatki, error } = await supabase.from("wydatki").select("kwota")
        .eq("user_id", p.user_id).eq("kategoria", p.kategoria).gte("data", p.okres_od).lte("data", p.okres_do);
      if (error) throw error;
      const wydano = (wydatki || []).reduce((s: number, w: { kwota: number }) => s + Number(w.kwota), 0);
      const reszta = Math.round((Number(p.kwota) - wydano) * 100) / 100;
      if (reszta !== 0) {
        const { error: blad } = await supabase.from("majatek_ruchy").insert({
          user_id: p.user_id, konto: "gotowka", data: p.okres_do, kwota: reszta, budzet_pobranie_id: p.id,
          opis: (reszta > 0 ? "Zostało z: budżet " : "Ponad: budżet ") + p.kategoria
        });
        if (blad) throw blad;
        wpis(p.user_id).reszta += reszta;
      }
    } catch (e) {
      console.error("Rozliczenie budżetu", p.id, e);
      await supabase.from("budzety_pobrania").update({ rozliczone: false }).eq("id", p.id);
    }
  }

  // 2. Pobranie budżetów bieżącego okresu: najnowszy zestaw budżetów każdego konta (ten, który apka skopiowałaby dalej)
  const { data: budzety, error: bladB } = await supabase.from("budzety")
    .select("user_id, tydzien_od, okres_do, kategoria, kwota, miesieczny")
    .lte("tydzien_od", dzis).gte("tydzien_od", dodajDni(dzis, -70));
  if (bladB) throw bladB;
  const najnowsze: Record<string, string> = {};
  for (const b of budzety || []) if (!najnowsze[b.user_id] || b.tydzien_od > najnowsze[b.user_id]) najnowsze[b.user_id] = b.tydzien_od;
  const zestaw = (budzety || []).filter((b: { user_id: string; tydzien_od: string }) => b.tydzien_od === najnowsze[b.user_id]);
  const uzytkownicy = Object.keys(najnowsze);
  if (!uzytkownicy.length) return raport;
  const { data: istniejace, error: bladP } = await supabase.from("budzety_pobrania").select("*")
    .in("user_id", uzytkownicy).gte("okres_do", poniedzialek < poczMies ? poniedzialek : poczMies);
  if (bladP) throw bladP;

  for (const b of zestaw) {
    const kwota = Math.round(Number(b.kwota) * 100) / 100;
    if (!(kwota > 0)) continue;
    const miesieczny = b.miesieczny || Date.parse(b.okres_do) - Date.parse(b.tydzien_od) > 7 * 86400000;
    const od = miesieczny ? poczMies : poniedzialek;
    if (od < (miesieczny ? START_MIES : START_TYG)) continue;
    // Tydzień już pokryty pobraniem miesięcznym tej kategorii (zmiana z miesięcznego na tygodniowy w trakcie miesiąca)
    if (!miesieczny && (istniejace || []).some((p: Pobranie) =>
      p.user_id === b.user_id && p.kategoria === b.kategoria && p.miesieczny && p.okres_od <= od && p.okres_do >= od)) continue;
    const { data: nowe, error } = await supabase.from("budzety_pobrania").upsert({
      user_id: b.user_id, kategoria: b.kategoria, okres_od: od, okres_do: miesieczny ? koniecMiesiaca(od) : dodajDni(od, 6),
      kwota, miesieczny
    }, { onConflict: "user_id,kategoria,okres_od", ignoreDuplicates: true }).select("id");
    if (error) { console.error("Pobranie budżetu", b, error); continue; }
    if (!nowe || !nowe.length) continue;
    const { error: blad } = await supabase.from("majatek_ruchy").insert({
      user_id: b.user_id, konto: "gotowka", data: od, kwota: -kwota, budzet_pobranie_id: nowe[0].id,
      opis: (miesieczny ? "Budżet miesięczny: " : "Budżet: ") + b.kategoria
    });
    if (blad) {
      console.error("Ruch budżetu", b, blad);
      await supabase.from("budzety_pobrania").delete().eq("id", nowe[0].id);
      continue;
    }
    wpis(b.user_id).pobrane.push({ kategoria: b.kategoria, kwota, miesieczny });
  }

  // 3. Jedno powiadomienie na konto
  for (const [uid, r] of Object.entries(raport)) {
    const suma = r.pobrane.reduce((s, p) => s + p.kwota, 0);
    let body = suma ? "Odjęto " + zl(suma) + " z gotówki: " + r.pobrane.map((p) => p.kategoria + " " + zl(p.kwota)).join(", ") + "." : "";
    const reszta = Math.round(r.reszta * 100) / 100;
    if (reszta) body += (body ? " " : "") + (reszta > 0
      ? "Z poprzedniego okresu zostało " + zl(reszta) + " – wróciło do gotówki."
      : "Poprzedni okres ponad budżet o " + zl(reszta) + " – odjęte z gotówki.");
    if (body) await wyslijPush(supabase, uid, { title: "Budżety z Oszczędności", tag: "majatek-budzety", body });
  }
  return raport;
}

// deno-lint-ignore no-explicit-any
async function wyslijPush(supabase: any, userId: string, tresc: { title: string; tag: string; body: string }) {
  const publiczny = Deno.env.get("VAPID_PUBLIC_KEY");
  if (!publiczny) return;
  webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT")!, publiczny, Deno.env.get("VAPID_PRIVATE_KEY")!);
  const { data: subskrypcje } = await supabase.from("push_subskrypcje").select("*").eq("user_id", userId);
  for (const sub of subskrypcje || []) {
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(tresc));
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) {
        await supabase.from("push_subskrypcje").delete().eq("id", sub.id);
      } else {
        console.error("Błąd wysyłki push:", err);
      }
    }
  }
}

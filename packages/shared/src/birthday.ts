function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function startOfUTCDate(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export interface NextBirthdayInfo {
  /** ISO 8601 tarih (yyyy-MM-dd) — o yılki (gerekirse kaydırılmış) kutlama günü */
  nextBirthdayDate: string;
  daysUntil: number;
  turningAge: number;
}

/**
 * Bir sonraki doğum gününe kaç gün kaldığını ve o gün kaç yaşına girileceğini hesaplar.
 * 29 Şubat doğumlular, artık yılı olmayan yıllarda 28 Şubat'ta kutlanmış sayılır.
 */
export function getNextBirthdayInfo(
  birthDate: string | Date,
  today: string | Date = new Date()
): NextBirthdayInfo {
  const birth = startOfUTCDate(new Date(birthDate));
  const now = startOfUTCDate(new Date(today));

  const birthMonth = birth.getUTCMonth();
  const birthDay = birth.getUTCDate();
  const birthYear = birth.getUTCFullYear();

  function birthdayInYear(year: number): Date {
    if (birthMonth === 1 && birthDay === 29 && !isLeapYear(year)) {
      return new Date(Date.UTC(year, 1, 28));
    }
    return new Date(Date.UTC(year, birthMonth, birthDay));
  }

  let candidate = birthdayInYear(now.getUTCFullYear());
  if (candidate.getTime() < now.getTime()) {
    candidate = birthdayInYear(now.getUTCFullYear() + 1);
  }

  const msPerDay = 24 * 60 * 60 * 1000;
  const daysUntil = Math.round((candidate.getTime() - now.getTime()) / msPerDay);
  const turningAge = candidate.getUTCFullYear() - birthYear;

  return {
    nextBirthdayDate: candidate.toISOString().slice(0, 10),
    daysUntil,
    turningAge,
  };
}

/**
 * Seçilen günü cihazın yerel takvimine göre "yyyy-MM-dd" yapar. toISOString() UTC'ye
 * çevirdiği için UTC'nin doğusunda (örn. Türkiye) tarihi bir gün geri kaydırır.
 */
export function toDateOnly(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * "yyyy-MM-dd" (ya da API'nin döndürdüğü UTC gece yarısı ISO metni) değerini, aynı takvim
 * gününün yerel öğlen 12:00'si olan Date'e çevirir. new Date(value) UTC'nin batısında
 * bir önceki günü gösterir.
 *
 * Gece yarısı kullanılmıyor: Android tarih seçici geçmiş saat dilimi kurallarını (örn.
 * Türkiye'de 2016 öncesi kış UTC+2) uygularken JS motoru uygulamayabiliyor. Aradaki
 * bir saat, gece yarısında tutulan tarihi komşu güne kaydırır.
 */
export function parseDateOnly(value: string): Date {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}

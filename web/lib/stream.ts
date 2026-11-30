/**
 * Kata-kata untuk tautan siaran sebuah laga.
 *
 * **Platformnya sengaja tidak disebut.** Sempat ditulis begitu ("Tonton di
 * YouTube", diturunkan dari host) dan itu keliru: organizer boleh menyiarkan di
 * mana saja — TikTok, Instagram, situs klub, channel daerah — jadi menamai satu
 * platform di kartu menjanjikan tempat tertentu untuk tautan yang belum tentu ke
 * sana. Host yang tak dikenal lalu jatuh ke kata generik, sehingga dua kartu di
 * satu jadwal berbunyi beda soal hal yang sama. Satu kalimat untuk semuanya
 * menghapus kedua masalah itu sekaligus.
 *
 * Tetap satu penjawab, seperti tiap helper label lain di sini: kartu publik,
 * dialog detail, dan editor organizer sama-sama butuh kalimat ini, dan tiga
 * salinan akan menyimpang jadi tiga sebutan untuk satu tautan.
 */

/** Penanda di kartu — menyatakan ada siarannya, bukan mengajak klik. */
export const STREAM_LABEL = "Live streaming";

/** Tombol yang benar-benar membuka tautannya. */
export function watchLabel(): string {
  return "Tonton live streaming";
}

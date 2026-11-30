/**
 * Nama tim dan nama pemain selalu disimpan kapital, supaya roster, kartu
 * peserta, bagan pertandingan, dan sertifikat tampil seragam apa pun cara user
 * mengetiknya.
 *
 * Jalankan di setiap keystroke (pola sama seperti `phoneInput`) agar teks yang
 * di-paste ikut terkapitalkan. Panjang string tidak berubah, jadi posisi kursor
 * tetap saat user mengedit di tengah teks.
 */
export function nameInput(v: string): string {
  return v.toUpperCase();
}

/**
 * Inisial untuk avatar: "Ammar Wijaya" → "AW".
 *
 * Satu kata memberi satu huruf, dan nama kosong memberi "?" alih-alih sebuah
 * lingkaran kosong yang terbaca seperti gambar yang gagal dimuat.
 *
 * Dulu ada **enam** salinan fungsi ini (roster, leaderboard, disiplin,
 * pendaftaran, dashboard peserta, blok akun di sidebar) dan keenamnya sudah
 * menyimpang: empat mengambil dua kata **pertama** sementara yang lain
 * mengambil kata pertama dan **terakhir**, jadi "Ammar Wijaya Pratama" tampil
 * "AW" di satu layar dan "AP" di layar sebelahnya untuk orang yang sama.
 * Empat di antaranya juga pecah pada spasi ganda — `"A  B".split(" ")`
 * menyelipkan string kosong, dan `""[0]` adalah `undefined`, yang dicetak
 * sebagai "undefined" di dalam avatar.
 *
 * Kata pertama + terakhir yang dipilih, bukan dua kata pertama: nama Indonesia
 * sering membawa gelar atau nama tengah ("Ahmad Rizki Pratama"), dan yang
 * dikenali orang adalah ujung-ujungnya.
 */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";

  const first = parts[0][0];
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";

  return (first + last).toUpperCase();
}

"use client";

const GROUPS: Array<{ title: string; rows: Array<[string[], string]> }> = [
  {
    title: "Menonton",
    rows: [
      [["↑", "PgUp"], "Channel selanjutnya (CH+)"],
      [["↓", "PgDn"], "Channel sebelumnya (CH−)"],
      [["0–9"], "Ketik nomor channel (Enter = langsung)"],
      [["B"], "Kembali ke channel sebelumnya"],
      [["S"], "Ganti sumber stream"],
      [["I"], "Info channel"],
    ],
  },
  {
    title: "Menu",
    rows: [
      [["Enter"], "Daftar channel"],
      [["G"], "Panduan channel (grid)"],
      [["/"], "Cari channel"],
      [["V", "*"], "Tandai favorit"],
      [["Esc"], "Tutup menu"],
    ],
  },
  {
    title: "Suara & layar",
    rows: [
      [["←", "→"], "Volume − / +"],
      [["M"], "Bisukan"],
      [["Space", "K"], "Putar / jeda"],
      [["Shift", "← →"], "Mundur / maju 10 detik"],
      [["F"], "Layar penuh"],
      [["R"], "Muat ulang playlist"],
    ],
  },
];

export default function HelpOverlay({ onClose }: { onClose: () => void }) {
  return (
    <div className="tv-help-wrap" onMouseDown={onClose}>
      <div
        className="tv-help"
        role="dialog"
        aria-modal="true"
        aria-label="Bantuan keyboard"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <p className="tv-kicker">RereTv</p>
          <h2>Kontrol Keyboard</h2>
        </header>
        <div className="tv-help-grid">
          {GROUPS.map((group) => (
            <section key={group.title}>
              <h3>{group.title}</h3>
              {group.rows.map(([keys, label]) => (
                <div className="tv-help-row" key={label}>
                  <span className="tv-help-keys">
                    {keys.map((key) => (
                      <kbd key={key}>{key}</kbd>
                    ))}
                  </span>
                  <span>{label}</span>
                </div>
              ))}
            </section>
          ))}
        </div>
        <footer>Tekan <kbd>H</kbd>, <kbd>?</kbd> atau <kbd>Esc</kbd> untuk menutup</footer>
      </div>
    </div>
  );
}

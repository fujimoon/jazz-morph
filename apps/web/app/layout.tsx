import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@jazz-morph/ui/styles.css';

export const metadata: Metadata = {
  title: 'Jazz Morph — mp3 から楽譜と創発的な再演奏へ',
  description:
    'mp3 を読み込んでピッチ・EQ を編集し、採譜して PDF 楽譜を作り、楽譜と演奏を数値化して、ライフゲームと強化学習で創発的に変化させる Web アプリ。',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ja">
      <body>
        <div id="root">{children}</div>
      </body>
    </html>
  );
}

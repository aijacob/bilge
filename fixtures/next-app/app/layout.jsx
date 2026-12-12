import Header from '../components/Header.jsx';

export const metadata = { title: 'next-app' };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <Header />
        {children}
      </body>
    </html>
  );
}

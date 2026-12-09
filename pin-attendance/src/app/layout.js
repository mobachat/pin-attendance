import "./globals.css";

export const metadata = {
  title: "PIN Attendance System",
  description: "Geofenced PIN-based classroom attendance tracker",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
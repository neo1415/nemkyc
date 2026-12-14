import React, { useState } from 'react';
import { ThemeProvider } from '@mui/material/styles';
import AdminSidebar from './AdminSidebar';
import Header from './Header';
import { staffTheme } from '../../theme/staffTheme';

/**
 * The staff panel frame: sidebar, top bar and one Material UI theme for every staff page and
 * dialog. Loaded on demand, so customers never download it (audit P-01).
 */
const StaffShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  return (
    <ThemeProvider theme={staffTheme}>
      <div className="flex h-screen bg-background text-foreground">
        <AdminSidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <Header onMenuClick={() => setSidebarOpen((value) => !value)} />
          <main id="main" className="flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</div>
          </main>
        </div>
      </div>
    </ThemeProvider>
  );
};

/**
 * Staff pages opened by someone without the staff panel (brokers on their customer lists): the
 * site navbar stays, but the page gets the same theme and page margins as inside the panel.
 */
export const StaffPageFrame: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <ThemeProvider theme={staffTheme}>
    <div className="mx-auto w-full max-w-[1400px] px-4 py-6 text-foreground sm:px-6 lg:px-8 lg:py-8">{children}</div>
  </ThemeProvider>
);

export default StaffShell;

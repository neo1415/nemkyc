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
      <div className="flex h-screen bg-[#fbf8f6] text-[#1f1a1a]">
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

export default StaffShell;

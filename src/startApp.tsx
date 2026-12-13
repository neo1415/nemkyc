import type { ComponentType } from 'react';
import type { Root } from 'react-dom/client';
import StartupError from './components/common/StartupError';

/**
 * Load the app and render it, or render a plain error page if loading fails.
 *
 * Firebase and other modules set themselves up when they are first imported. If that throws (for
 * example a missing or wrong API key), a static import would stop the script before React starts
 * and leave a blank white page (audit U-01). Loading the app with import() turns that into a
 * rejected promise we can catch.
 */
export async function startApp(root: Root, loadApp: () => Promise<{ default: ComponentType }>): Promise<void> {
  try {
    const { default: App } = await loadApp();
    root.render(<App />);
  } catch (error) {
    console.error('NEM Forms could not start:', error);
    root.render(<StartupError />);
  }
}

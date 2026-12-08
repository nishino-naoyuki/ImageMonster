import { render } from 'preact';
import { DebugSimulatorApp } from './DebugSimulatorApp.tsx';
import './debugStyles.css';

const root = document.getElementById('debug-app');
if (root) {
  render(<DebugSimulatorApp />, root);
}

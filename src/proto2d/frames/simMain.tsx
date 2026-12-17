import { render } from 'preact';
import { MotionSim } from './MotionSim.tsx';
import './frames.css';
import './sim.css';

const root = document.getElementById('sim-root');
if (root) render(<MotionSim />, root);

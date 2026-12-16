import { render } from 'preact';
import { FramesProto } from './FramesProto.tsx';
import { FramesGrid } from './FramesGrid.tsx';
import './frames.css';

const root = document.getElementById('frames-root');
if (root) render(new URLSearchParams(location.search).has('grid') ? <FramesGrid /> : <FramesProto />, root);

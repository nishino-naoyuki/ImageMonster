import { render } from 'preact';
import { CutoutProto } from './CutoutProto.tsx';
import { CutoutGrid } from './CutoutGrid.tsx';
import '../proto2d.css';

const root = document.getElementById('cutout-root');
if (root) {
  render(new URLSearchParams(location.search).has('grid') ? <CutoutGrid /> : <CutoutProto />, root);
}

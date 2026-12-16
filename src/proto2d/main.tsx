import { render } from 'preact';
import { BattleProto } from './BattleProto.tsx';
import './proto2d.css';

const root = document.getElementById('battle2d-root');
if (root) {
  render(<BattleProto />, root);
}

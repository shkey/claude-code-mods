import type { ClientModule } from 'claude-code'

// 放在原生 Button 后面，只有父级被悬停时才有尺寸。点击仍由 Button 处理，
// 否则宿主会把 ui.message 中打开的面板当成非用户操作，在窄窗拒绝显示。
const Hover: ClientModule<null,boolean> = (_,surface) => {
  const over = surface.isWindowFocused && surface.columns > 0 && surface.rows > 0
  if (over !== (surface.state ?? false)) {
    surface.setState(over)
    surface.post({isOver:over})
  }
  const { Box } = surface.elements
  return <Box />
}
export default Hover

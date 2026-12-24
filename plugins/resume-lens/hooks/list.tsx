import type { ClientModule } from 'claude-code'

type Props = { rows: { id: string; title: string; meta: string; preview: string; error: boolean }[]; selected: string }

// 原生卡片在悬停和焦点位置分别画竖线。列表只按同一个选中 ID 画竖线和箭头。
const List: ClientModule<Props, string> = ({ rows, selected }, surface) => {
  const { Box, Text } = surface.elements
  surface.onPointer(event => {
    if (event.type !== 'down' && event.type !== 'up') return
    const id = rows[Math.floor(event.y / 3)]?.id
    if (event.type === 'down') {
      surface.setState(event.button === 'left' && id ? id : '')
      return
    }
    if (id && surface.state === id && event.x >= 0 && (!surface.columns || event.x < surface.columns))
      surface.post({ pick: id })
    surface.setState('')
  })
  surface.onKey(event => {
    if (!event.ctrl && !event.meta) surface.post({ key: event.key, selected })
  })
  return <Box flexDirection="column">
    {rows.map(r => {
      const active = selected === r.id
      const bar = active ? '┃' : ' '
      return <Box key={`pick:${r.id}`} height={3} flexDirection="column">
        <Text wrap="truncate" color={active ? '#80a9ed' : undefined} bold={active}>{active ? '┃❯ ' : '   '}{r.title}</Text>
        <Text wrap="truncate"><Text color="#80a9ed">{bar}</Text><Text dimColor>  {r.meta}</Text></Text>
        <Text wrap="truncate"><Text color="#80a9ed">{bar}</Text><Text color={r.error ? '#d69752' : undefined} dimColor={!r.error}>  {r.preview}</Text></Text>
      </Box>
    })}
  </Box>
}
export default List

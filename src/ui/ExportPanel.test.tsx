import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import ExportPanel from '@/ui/ExportPanel'

const KEY = 'mb-music-folder'

function setup() {
  const onExport = vi.fn()
  const onClose = vi.fn()
  render(<ExportPanel folders={['Techno']} onExport={onExport} onClose={onClose} />)
  return { onExport, onClose }
}
const click = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const type = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } })

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('ExportPanel', () => {
  it('shows the formats first, without asking for a folder', () => {
    setup()
    expect(screen.getByRole('button', { name: /Rekordbox XML/ })).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('downloads the set sheet in one click and closes', () => {
    const { onExport, onClose } = setup()
    click(/Set sheet/)
    expect(onExport).toHaveBeenCalledWith('sheet', null)
    expect(onClose).toHaveBeenCalled()
  })

  it('downloads an M3U8 in one click, then says where to put it', () => {
    const { onExport } = setup()
    click(/M3U8/)
    expect(onExport).toHaveBeenCalledWith('m3u8', null)
    expect(screen.getByRole('status')).toHaveTextContent(/your “Techno” folder/)
  })

  it('offers a coffee once the set is downloaded, and counts the click', () => {
    const gtag = vi.fn()
    Object.assign(window, { gtag })
    setup()
    expect(screen.queryByRole('link', { name: /coffee/ })).toBeNull()
    click(/M3U8/)
    const tip = screen.getByRole('link', { name: /Buy me a coffee/ })
    expect(tip).toHaveAttribute('href', 'https://ko-fi.com/mixbuilder')
    expect(tip).toHaveAttribute('target', '_blank')
    fireEvent.click(tip)
    expect(gtag).toHaveBeenCalledWith('event', 'tip_clicked', { from: 'export' })
    delete (window as { gtag?: unknown }).gtag
  })

  it('asks for the folder before a rekordbox export, then links the files', () => {
    const { onExport } = setup()
    click(/Rekordbox XML/)
    expect(onExport).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled()

    type('Music')
    expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled()
    expect(screen.getByText(/Paste the full path, e\.g\./)).toBeInTheDocument()

    type('C:\\Music\\Techno')
    click(/^Download$/)
    expect(onExport).toHaveBeenCalledWith(
      'rekordbox',
      expect.objectContaining({ drive: 'C:', segments: ['Music', 'Techno'] }),
    )
    expect(screen.getByRole('status')).not.toHaveTextContent(/missing/)
    expect(localStorage.getItem(KEY)).toBe('C:\\Music\\Techno')
  })

  it('still allows a rekordbox export without the folder, with a warning', () => {
    const { onExport } = setup()
    click(/Rekordbox XML/)
    click(/Download without it/)
    expect(onExport).toHaveBeenCalledWith('rekordbox', null)
    expect(screen.getByRole('status')).toHaveTextContent(/missing until you relocate/)
  })

  it('exports rekordbox in one click once the folder is remembered', () => {
    localStorage.setItem(KEY, '/Users/me/Music')
    const { onExport } = setup()
    click(/Rekordbox XML/)
    expect(onExport).toHaveBeenCalledWith('rekordbox', expect.objectContaining({ style: 'posix' }))
  })

  it('lets you change the remembered folder', () => {
    localStorage.setItem(KEY, '/Users/me/Music')
    const { onExport } = setup()
    click(/Change/)
    type('/Users/me/DJ')
    click(/Save/)
    click(/M3U8/)
    expect(onExport).toHaveBeenCalledWith(
      'm3u8',
      expect.objectContaining({ segments: ['Users', 'me', 'DJ'] }),
    )
  })
})

import { useEffect, useState, type ReactNode } from 'react'
import { Outlet } from 'react-router-dom'
import { ChatsProvider } from '../chats'
import { CollectionsProvider } from '../collections'
import { DocumentsProvider } from '../documents'
import { LoginProvider, useLogin } from '../login'
import { Header } from './Header'
import { NoWorkspace } from './NoWorkspace'
import { Sidebar } from './Sidebar'
import { Whip } from './Whip'

const NARROW = '(max-width: 899px)'
const isNarrow = () => window.matchMedia?.(NARROW).matches ?? false

export function Layout() {
  const [sidebarOpen, setSidebarOpen] = useState(() => !isNarrow())

  useEffect(() => {
    const query = window.matchMedia?.(NARROW)
    const onChange = () => setSidebarOpen(!isNarrow())
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isNarrow()) setSidebarOpen(false)
    }
    query?.addEventListener('change', onChange)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      query?.removeEventListener('change', onChange)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  return (
    <LoginProvider>
      <WorkspaceOnly>
        <CollectionsProvider>
          <DocumentsProvider>
            <ChatsProvider>
              <div className="app">
                {sidebarOpen && (
                  <>
                    <div className="backdrop" onClick={() => setSidebarOpen(false)} />
                    <Sidebar
                      onClose={() => setSidebarOpen(false)}
                      onNavigate={() => isNarrow() && setSidebarOpen(false)}
                    />
                  </>
                )}
                <div className="main">
                  <Header sidebarOpen={sidebarOpen} onOpenSidebar={() => setSidebarOpen(true)} />
                  <main className="content">
                    <Outlet />
                  </main>
                </div>
              </div>
              <Whip />
            </ChatsProvider>
          </DocumentsProvider>
        </CollectionsProvider>
      </WorkspaceOnly>
    </LoginProvider>
  )
}

/** Loads nothing for someone without a workspace, and forgets what was loaded when they are removed from it. */
function WorkspaceOnly({ children }: { children: ReactNode }) {
  return useLogin().me?.role === null ? <NoWorkspace /> : children
}

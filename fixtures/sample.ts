// fixtures/sample.ts — example file for clone-nvim
import { useState, useEffect, useCallback } from "react"

export interface User {
  id: string
  name: string
  email: string
  role: "admin" | "user"
}

export function useUser(id: string) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)

  const fetchUser = useCallback(async () => {
    setLoading(true)
    const res = await fetch(`/api/users/${id}`)
    const data: User = await res.json()
    setUser(data)
    setLoading(false)
  }, [id])

  useEffect(() => {
    fetchUser()
  }, [fetchUser])

  return { user, loading, refetch: fetchUser }
}

// try: w b e 0 $ gg G  x dd yy p u <C-r>  / search  :w :q

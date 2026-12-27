import { useStore } from '@/store'
import { useAllParticipants } from '@/hooks'
import { ParticipantsRow } from '@/editor'
import { SettingsSection, SettingsRow } from './SettingsSection'

/** Which person in this vault is the user of this device — what the filter's "Only me" keeps. */
export function ThisIsMeSection({ vaultId }: { vaultId: string }) {
  const me = useStore(s => s.thisIsMe[vaultId])
  const setThisIsMe = useStore(s => s.setThisIsMe)
  const items = useStore(s => s.items)
  const allParticipants = useAllParticipants(items, vaultId)

  return (
    <SettingsSection>
      <SettingsRow
        label="This is me"
        description={'Lets the filter menu show "Only me". Stored on this device only, so each person sharing the folder sets their own.'}
      >
        <ParticipantsRow
          single
          participants={me ? [me] : []}
          onChange={next => setThisIsMe(vaultId, next[0] ?? '')}
          allParticipants={allParticipants}
        />
      </SettingsRow>
    </SettingsSection>
  )
}

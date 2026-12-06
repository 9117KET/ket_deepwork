/**
 * components/journal/JournalRecordHost.tsx
 *
 * The recorder sheet as Today opens it: the device's own outbox, and the two
 * ways out to the journal page. Loaded lazily, the first time the button is
 * tapped, so Today's bundle carries only the button.
 */

import { useNavigate } from 'react-router-dom'
import { RecordSheet } from './RecordSheet'
import { deviceOutbox } from '../../storage/journalOutbox'

interface JournalRecordHostProps {
  userId: string
  secondsLeftToday: number
  onClose: () => void
}

export default function JournalRecordHost({ userId, secondsLeftToday, onClose }: JournalRecordHostProps) {
  const navigate = useNavigate()
  return (
    <RecordSheet
      outbox={deviceOutbox()}
      userId={userId}
      secondsLeftToday={secondsLeftToday}
      onClose={onClose}
      onWriteInstead={() => {
        onClose()
        navigate('/journal?write=1')
      }}
      onOpenJournal={() => {
        onClose()
        navigate('/journal')
      }}
    />
  )
}

import { redirect } from 'next/navigation'

/** Pipelines live on the Contacts board now; old links keep working. */
export default function PipelinesPage() {
  redirect('/contacts?view=board&pipeline=first')
}

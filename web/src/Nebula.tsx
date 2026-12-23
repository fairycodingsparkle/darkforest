import sky from './skies/3.webp'

/** The simulated nebula behind the lobby's heading. The match page draws its own sky. */
export const Nebula = () => <div className="nebula" aria-hidden="true" style={{ backgroundImage: `url(${sky})` }} />

"""Source interface: yield normalized MinistryEntry objects."""
from abc import ABC, abstractmethod
from collections.abc import Iterator
from ministry_facts.core.models import MinistryEntry


class SchemaError(Exception):
    """Source HTML/JSON layout drifted (e.g. unknown columns) so a parse that
    *should* have produced rows silently yields none. Raised loudly to stop an
    incomplete upload, rather than uploading 0 rows as if the source were empty.
    """


class Source(ABC):
    name: str  # e.g. 'tarim', 'titck', 'gubis', 'eu'

    @abstractmethod
    def fetch(self, since: str | None = None) -> Iterator[MinistryEntry]:
        ...

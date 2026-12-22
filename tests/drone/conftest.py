import shutil
from pathlib import Path

import geopandas as gpd
import pytest
from shapely.geometry import box

from tests.fluxo.hublocal import aplicar, banco, migracoes

CRS = 31983


@pytest.fixture
def talhoes():
    """Dois talhões de 100 x 100 m (1 ha cada), lado a lado."""
    return gpd.GeoDataFrame(
        {'TALHAO': [1, 2], 'AREA_PROD': [1.0, 1.0]},
        geometry=[box(0, 0, 100, 100), box(100, 0, 200, 100)], crs=CRS)


@pytest.fixture
def grava_shp(tmp_path):
    """grava_shp(nome, geoms, crs) -> caminho do .shp."""
    def _grava(nome, geoms, crs=CRS):
        caminho = tmp_path / f'{nome}.shp'
        gpd.GeoDataFrame({'id': list(range(len(geoms)))}, geometry=geoms, crs=crs).to_file(caminho)
        return caminho
    return _grava


RAIZ = Path(__file__).resolve().parents[2]


@pytest.fixture(scope='module')
def banco_drone():
    """Postgres temporário com a cadeia inteira de migrações (stub de PostGIS); um por módulo de teste."""
    if not shutil.which('initdb'):
        pytest.skip('Postgres local (initdb) não encontrado no PATH')
    with banco(RAIZ) as con:
        for m in migracoes(RAIZ):
            aplicar(con, m)
        yield con


@pytest.fixture
def banco_drone_descartavel():
    """Um banco novo por teste, para os que desfazem a migration."""
    if not shutil.which('initdb'):
        pytest.skip('Postgres local (initdb) não encontrado no PATH')
    with banco(RAIZ) as con:
        for m in migracoes(RAIZ):
            aplicar(con, m)
        yield con

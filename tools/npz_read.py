"""Reads arrays from a NumPy .npz file with the standard library only (no NumPy).

Only plain little-endian numeric and unicode arrays, which is what Google's
GNM head file holds. Object arrays (pickles) are refused, so reading the file
never runs code from it.
"""
import array
import ast
import zipfile

_TYPECODES = {'<f4': 'f', '<i4': 'i', '<f8': 'd', '<i8': 'q', '|u1': 'B', '<u2': 'H', '<i2': 'h'}


class Npz:
  def __init__(self, path):
    self._zip = zipfile.ZipFile(path)

  def names(self):
    return [n[:-4] for n in self._zip.namelist() if n.endswith('.npy')]

  def header(self, name):
    return self._read(name, header_only=True)[0]

  def _read(self, name, header_only=False):
    with self._zip.open(name + '.npy') as f:
      if f.read(6) != b'\x93NUMPY':
        raise ValueError(f'{name}: not a .npy array')
      major = f.read(2)[0]
      header_len = int.from_bytes(f.read(2 if major == 1 else 4), 'little')
      header = ast.literal_eval(f.read(header_len).decode('latin1'))
      if header.get('fortran_order'):
        raise ValueError(f'{name}: Fortran order not supported')
      if header['descr'] == '|O':
        raise ValueError(f'{name}: object arrays are refused')
      return header, (None if header_only else f.read())

  def numeric(self, name):
    """Returns (shape, flat array.array) for a numeric array."""
    header, data = self._read(name)
    code = _TYPECODES.get(header['descr'])
    if code is None:
      raise ValueError(f'{name}: unsupported dtype {header["descr"]}')
    values = array.array(code)
    values.frombytes(data)
    return tuple(header['shape']), values

  def strings(self, name):
    """Returns a list of str for a unicode ('<U') array (0-d gives one item)."""
    header, data = self._read(name)
    descr = header['descr']
    if not descr.startswith('<U'):
      raise ValueError(f'{name}: not a unicode array ({descr})')
    width = int(descr[2:]) * 4
    count = len(data) // width if width else 0
    return [data[i * width:(i + 1) * width].decode('utf-32-le').rstrip('\x00') for i in range(count)]
